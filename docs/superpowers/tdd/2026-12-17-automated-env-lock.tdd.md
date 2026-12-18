# TDD Evidence — Automated env lock/unlock via `ENV_SECRET_PASSWORD`

- Source spec: [`docs/superpowers/specs/2026-12-17-automated-env-lock-design.md`](../specs/2026-12-17-automated-env-lock-design.md)
- Implementation plan: [`docs/superpowers/plans/2026-12-17-automated-env-lock.md`](../plans/2026-12-17-automated-env-lock.md)
- Implementation window: 2026-12-17 to 2026-12-18, one commit per task on `main`
- Test scripts:
  - `selftest.mjs` — assert-based unit checks for `inspect.mjs` (inspector report shape, leak checks).
  - `auto-selftest.mjs` — end-to-end checks for `auto.mjs` against the real `env-secret@1.0.1` package installed in a throwaway temp project.

All tests use fake fixture values only. This document quotes commands, test names, PASS lines, and non-sensitive assertion text; it contains no env contents, passwords, recovery codes, or fixture values.

## User journeys

1. As an agent user, I want the agent to lock my `.env` / `.env.local` automatically when `ENV_SECRET_PASSWORD` is set, so that I get encrypted `.secret` files and a recovery file path without pasting secrets into chat.
2. As a project owner, I want the agent to restore env files without overwriting existing plaintext unless I approve `--overwrite`, so that uncommitted local edits are never silently destroyed.
3. As a user who forgot the env password, I want recovery from the backed-up recovery file plus a new `ENV_SECRET_PASSWORD`, so that I can rotate the password and keep working.
4. As a user who has not set `ENV_SECRET_PASSWORD`, I want the skill to fall back to the existing manual interactive handoff, so that nothing changes for the manual workflow.

## Task report

Commands were run from the repo root. RED excerpts are the real failures observed before implementation; GREEN excerpts are the real pass lines observed after implementation. Paths in quotes are shortened to `<repo>` where they were absolute local paths.

| Task | Files | Validation command | RED (observed) | GREEN (observed) | Guarantee |
|---|---|---|---|---|---|
| 1. Preflight password flag | `inspect.mjs`, `selftest.mjs` | `node selftest.mjs` | `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:` — `actual: undefined`, `expected: true` at `selftest.mjs:44`; exit 1. The new assertion read `passwordEnvSet` before the field existed. | `PASS inspect: no plaintext leak, metadata, variants, gitignore, readiness`; exit 0. | `passwordEnvSet` is `false` when `ENV_SECRET_PASSWORD` is empty, `true` when it is a non-empty string, and the value itself never appears in inspector stdout. |
| 2. Automated `lock` + recovery file | `auto.mjs`, `auto-selftest.mjs` | `node auto-selftest.mjs` | `AssertionError [ERR_ASSERTION]: missing password must exit 2: ... Error: Cannot find module '<repo>\auto.mjs'`; `1 !== 2`; 0 scenarios passed. `auto.mjs` did not exist yet. | `PASS auto lock: lock, gates, recovery file, no leaks`; exit 0. | Missing/empty password exits 2 naming only the variable and writes nothing; missing project-local `env-secret` exits 1 with install guidance; existing targets require `--overwrite`; a successful lock writes v2 secrets with 3 recovery slots and a valid recovery JSON; plaintext files are byte- and mtime-unchanged; unsupported variants are untouched; `.gitignore` gains only the exact missing lines; outputs never leak fixture values. |
| 2 fix (review finding) | `auto-selftest.mjs` | `node auto-selftest.mjs` | (review-driven hardening, not a failing test) Failure messages interpolated raw child stderr, which could print a leaked value if a future regression leaked one. | `PASS auto lock: lock, gates, recovery file, no leaks`; exit 0. | Every status assertion uses a static message, so the suite cannot echo child output or secrets into CI logs. |
| 3. Automated `unlock` | `auto.mjs`, `auto-selftest.mjs` | `node auto-selftest.mjs` | `AssertionError [ERR_ASSERTION]: unlock with a wrong password must exit 1`; `2 !== 1` at `auto-selftest.mjs:231`; exit 1. `unlock` was still rejected by `parseArgs` with the usage error (exit 2) instead of the decryption error (exit 1). | `PASS auto lock+unlock: gates, corrupt secret, no leaks`; exit 0. `node selftest.mjs` also passed. | Wrong password or corrupt secret exits 1 with the package message and writes nothing; unlock refuses to overwrite existing plaintext without `--overwrite`; with approval both fixtures are restored byte-exactly; `.secret` and recovery files are unchanged by unlock. |
| 4. Automated `recover` | `auto.mjs`, `auto-selftest.mjs` | `node auto-selftest.mjs` | `AssertionError [ERR_ASSERTION]: recover without --overwrite must exit 1`; `2 !== 1` at `auto-selftest.mjs:332`; exit 1. `recover` was rejected as an unknown command (exit 2) before the gate could exit 1. | `PASS auto: lock, unlock, recover; gates, rotation, no secret leaks`; exit 0. `node selftest.mjs` also passed. | `recover` requires `--overwrite` before reading anything; missing or malformed recovery files exit 1 leaving secrets and recovery file untouched; successful recovery rotates secrets and all recovery codes, old password fails, new password unlocks. |

## Test specification

| # | What is guaranteed | Test case / command | Type | Result | Evidence |
|---|---|---|---|---|---|
| 1 | `passwordEnvSet` is `false` with an empty variable and `true` with a non-empty one | `selftest.mjs`: `withoutEnv` / `withEnv` assertions | unit | PASS | `node selftest.mjs` |
| 2 | The password env value never appears in inspector stdout | `selftest.mjs`: sentinel-leak assertion | unit | PASS | `node selftest.mjs` |
| 3 | Inspector reports file metadata, unsupported variants, exact `.gitignore` detection, and readiness without leaking plaintext | `selftest.mjs`: report assertions | unit | PASS | `node selftest.mjs` |
| 4 | Missing and empty `ENV_SECRET_PASSWORD` exit 2, name the variable, write no secret or recovery file, and leak nothing | `auto-selftest.mjs` scenario 1 (missing/empty password) | e2e | PASS | `node auto-selftest.mjs` |
| 5 | A project without `env-secret` exits 1 with install guidance, leaves `.env` byte- and mtime-unchanged, and writes no outputs | `auto-selftest.mjs` scenario 2 (missing package) | e2e | PASS | `node auto-selftest.mjs` |
| 6 | An existing recovery file blocks `lock` without `--overwrite`, unchanged, with no secret written | `auto-selftest.mjs` scenario 3 (existing recovery file gate) | e2e | PASS | `node auto-selftest.mjs` |
| 7 | Successful `lock` writes both v2 secrets with 3 recovery slots and a valid recovery JSON (`version: 1`, valid timestamp, 3 unique codes) | `auto-selftest.mjs` scenario 4 (`lock` success) | e2e | PASS | `node auto-selftest.mjs` |
| 8 | `lock` leaves plaintext files and unsupported variants byte- and mtime-unchanged and never reports them as encrypted | `auto-selftest.mjs` scenario 4 (plaintext snapshots) | e2e | PASS | `node auto-selftest.mjs` |
| 9 | `.gitignore` keeps existing content and gains only the exact `.env`, `.env.local`, `.env-secret-recovery.json` lines | `auto-selftest.mjs` scenario 4 (`.gitignore` assertions) | e2e | PASS | `node auto-selftest.mjs` |
| 10 | A second `lock` without `--overwrite` exits 1 and changes no file | `auto-selftest.mjs` scenario 5 (re-lock gate) | e2e | PASS | `node auto-selftest.mjs` |
| 11 | Re-lock with `--overwrite` rotates all recovery codes and changes secret/recovery hashes while plaintext stays unchanged | `auto-selftest.mjs` scenario 6 (re-lock rotation) | e2e | PASS | `node auto-selftest.mjs` |
| 12 | `unlock` with a wrong password exits 1 with the package decryption message and writes nothing | `auto-selftest.mjs` scenario 7 (wrong password) | e2e | PASS | `node auto-selftest.mjs` |
| 13 | `unlock` restores both plaintext files byte-exactly and leaves `.secret` and recovery files unchanged | `auto-selftest.mjs` scenario 7 (restore) | e2e | PASS | `node auto-selftest.mjs` |
| 14 | `unlock` refuses to overwrite existing plaintext without `--overwrite`; with the flag it restores exactly | `auto-selftest.mjs` scenario 8 (overwrite gate) | e2e | PASS | `node auto-selftest.mjs` |
| 15 | A corrupt second secret exits 1 before writing any plaintext, and a restored secret unlocks cleanly | `auto-selftest.mjs` scenario 9 (corrupt secret) | e2e | PASS | `node auto-selftest.mjs` |
| 16 | `recover` without `--overwrite` exits 1 before touching any file | `auto-selftest.mjs` scenario 10 (recover gate) | e2e | PASS | `node auto-selftest.mjs` |
| 17 | `recover` with a missing recovery file exits 1, names the file, and recreates nothing | `auto-selftest.mjs` scenario 11 (missing recovery file) | e2e | PASS | `node auto-selftest.mjs` |
| 18 | `recover` with a malformed recovery file exits 1 and leaves secrets and the recovery file unchanged | `auto-selftest.mjs` scenario 12 (malformed recovery file) | e2e | PASS | `node auto-selftest.mjs` |
| 19 | Successful `recover` rotates both secrets and all recovery codes, keeps `.gitignore` lines, and leaves unsupported variants unchanged | `auto-selftest.mjs` scenario 13 (recover rotation) | e2e | PASS | `node auto-selftest.mjs` |
| 20 | After `recover` the old password fails and the new password unlocks both files exactly | `auto-selftest.mjs` scenario 14 (post-recover unlock) | e2e | PASS | `node auto-selftest.mjs` |
| 21 | No command prints env contents, the password, or recovery codes (checked after every invocation, including rotated code sets) | `auto-selftest.mjs`: `assertNoLeak` in all scenarios | e2e | PASS | `node auto-selftest.mjs` |
| 22 | POSIX outputs are written with mode `0600` | `auto-selftest.mjs` scenarios 4 and 13 (skipped on Windows) | e2e | PASS (skipped on win32) | `node auto-selftest.mjs` |

Final pre-commit verification for this report (2026-12-18, repo root):

```text
$ node selftest.mjs
PASS inspect: no plaintext leak, metadata, variants, gitignore, readiness
EXIT=0

$ node auto-selftest.mjs
PASS auto: lock, unlock, recover; gates, rotation, no secret leaks
EXIT=0
```

## Coverage and known gaps

- **No coverage instrumentation.** Both suites are assert-based Node scripts, not a coverage-instrumented framework; no line/branch percentages are produced. Coverage is expressed as the guarantee tables above.
- **Network dependency.** `auto-selftest.mjs` installs `env-secret@1.0.1` from npm into a temp project on every run. It needs network access and takes a few seconds; offline runs fail at the install assertion.
- **POSIX mode checks skipped on Windows.** The `0600` assertions are gated by `process.platform !== "win32"`. On Windows the mode bits are nominal (same limitation as `.secret` files), so mode enforcement is not verified on this host.
- **Uncovered error branches.** The "no plaintext source found" branch of `lock` and the "no `.secret` found" branch of `unlock` have no dedicated selftest case; both are single error paths that write nothing.
- **Commit/merge evidence.** Work landed as one commit per task on `main`, no squash or merge commits:
  - `ea99a33` — `feat: report ENV_SECRET_PASSWORD availability in preflight` (Task 1)
  - `d1c4137` — `feat: add automated lock helper with recovery file` (Task 2)
  - `6c52470` — `fix: keep auto selftest failure messages leak-free` (Task 2 fix)
  - `7f7f7d4` — `feat: add automated unlock helper` (Task 3)
  - `3fad3db` — `feat: add automated recovery helper` (Task 4)
  - `390b564` — `docs: document automated env lock mode in skill and portability guide` (Task 5)
  - `6448e0c` — `docs: update README and reference for automated env lock mode` (Task 6)
  - `fffa7cf` — `docs: fix automated mode accuracy in README and reference` (Task 6 fix)
  - The TDD evidence commit containing this document follows `fffa7cf`.

## Follow-up: local password prompt mode (2026-12-18)

User follow-up: when the skill is invoked, ask for the password directly instead of requiring `ENV_SECRET_PASSWORD` or an external TTY.

- Change: `auto.mjs` accepts `--prompt`. A non-empty `ENV_SECRET_PASSWORD` still wins; otherwise the helper opens a local masked dialog (Windows PowerShell WinForms, macOS `osascript` hidden answer, Linux `zenity`/`kdialog`). Password is never accepted as an argument, never asked in chat, never printed/logged/written to disk, and lives only in helper memory for the run. `--prompt` combines with `--overwrite`; usage string updated.
- Skill/workflow change: when `passwordEnvSet` is false, the agent runs `auto.mjs ... --prompt` instead of handing off the TTY-only CLI; manual handoff remains only when no local password dialog is available.
- Validation run from the repo root (actual observed output):

```text
$ node selftest.mjs
PASS inspect: no plaintext leak, metadata, variants, gitignore, readiness
EXIT=0

$ node auto-selftest.mjs
PASS auto: lock, unlock, recover; gates, rotation, no secret leaks
EXIT=0
```

- Added test coverage: unknown flags exit 2 and usage documents `--prompt`; re-lock uses `--overwrite --prompt` with `ENV_SECRET_PASSWORD` set, proving flag parsing and env-var precedence without opening a dialog.
- Prompt dialog mechanics verified separately with an offscreen WinForms form auto-filled and auto-closed through the same `powershell.exe -Command` path used by `auto.mjs`: exit 0, stdout round-tripped exactly, stderr empty. The real interactive dialog is not automated (no human typing in CI).
- Visibility regression found and fixed: Node's `windowsHide` option made the WinForms window invisible (`Visible` property true, Win32 `IsWindowVisible` false). The Windows prompt now omits `windowsHide` and uses `-WindowStyle Hidden`; the Win32 visibility check then passed (`apiVisible=True`).
- Commit: `b7b8d8b` — `feat: prompt for the env password in a local dialog`; visibility fix follows.
