# Automated env lock/unlock via `ENV_SECRET_PASSWORD`

## Intent

Remove the manual `npx env-secret lock` / `npx env-secret unlock` terminal step from the skill. When the user runs the skill, the agent should be able to lock or unlock `.env` / `.env.local` itself, without asking the user to type a password or run an interactive command.

## Why this needs a helper

The `env-secret` CLI deliberately requires a real TTY for `lock`, `unlock`, and `forget`, has no non-interactive mode, and prints recovery codes to stdout. It cannot be driven by the agent as-is.

The official `env-secret` package exports its programmatic API (`encryptEnv`, `decryptEnv`, `parseEncryptedEnv`, `generateRecoveryCodes`, `attachRecoverySlots`, `recoverPasswordFromSecret`). Using that API keeps all cryptography, format handling, and recovery logic inside the official package. Only orchestration (password source, file writes, approval gates, verification) moves into this skill.

## Chosen password source

Environment variable / CI secret: **`ENV_SECRET_PASSWORD`**.

- Read only by the helper from `process.env`.
- Never accepted as a CLI argument, never prompted, never printed, never included in errors, never written to disk.
- If missing or empty, the helper exits non-zero without touching files and names only the variable.
- The agent never asks the user to paste the password into chat. Users set it in their own shell/system environment or CI secret store before starting the agent.

## Approaches considered

1. **Drive the CLI through a pseudo-terminal with a saved password** — rejected: needs a platform-specific PTY dependency (not built into Node on Windows), still captures recovery codes, and fights the CLI's intentional security design.
2. **Use the official package's programmatic API with a helper** — chosen: works headlessly on every platform, uses official crypto/recovery functions, and lets the helper enforce the existing safety gates.
3. **Keep the manual handoff** — rejected: does not meet the user's request.

Password storage alternatives rejected during discussion: OS keychain (more platform dependencies) and local key file (weak protection).

## Design

Add `auto.mjs` beside `SKILL.md`. It is run with the project root as the working directory:

```text
node "<skill-dir>/auto.mjs" lock [--overwrite]
node "<skill-dir>/auto.mjs" unlock [--overwrite]
node "<skill-dir>/auto.mjs" recover [--overwrite]
```

`auto.mjs`:

- Checks Node.js 20+ and resolves `env-secret` from the target project's installed dependencies (not the skill folder). If `env-secret` is missing, it fails and tells the user to install it; it never installs anything itself.
- Supports only `.env` <-> `.env.secret` and `.env.local` <-> `.env.local.secret`, matching `env-secret` exactly.
- Reads the password only from `ENV_SECRET_PASSWORD`.
- Never prints or returns env contents, the password, or recovery-code values.
- Writes files atomically (temp file in the same directory, then rename) with mode `0600` on POSIX.

### Recovery code file

`lock` and `recover` generate three recovery codes with `generateRecoveryCodes()`. Since no human terminal is involved, the helper writes them to a project-root file:

```text
.env-secret-recovery.json
```

- Contains only the three recovery codes, a format version, and a creation timestamp. Never env values or the password.
- Written atomically with mode `0600`.
- The helper adds the exact line `.env-secret-recovery.json` to `.gitignore` (alongside the existing exact `.env` and `.env.local` lines) so Git ignores it.
- The agent must never read or print this file; it reports the path only. The user can back it up to a password manager and should not commit it.
- On POSIX the file permissions protect it; on Windows mode bits are nominal (same limitation as `.secret` files).

### `lock`

1. Discover present `.env` / `.env.local`. Fail if none.
2. Fail if any matching `.secret` **or** `.env-secret-recovery.json` already exists unless `--overwrite` is passed. Replacing `.secret` files rotates recovery codes and invalidates old ones; the skill asks the user for explicit approval before passing `--overwrite`.
3. Read plaintext internally; encrypt each file with `encryptEnv(buffer, password)`; verify `decryptEnv` reproduces the exact original bytes. Compute every output before writing anything.
4. Generate three recovery codes and attach recovery slots with `attachRecoverySlots`.
5. Ensure `.gitignore` has exact `.env`, `.env.local`, and `.env-secret-recovery.json` lines (append missing lines only; preserve existing content).
6. Write `.secret` files and the recovery file atomically. Plaintext files are only read, never modified, renamed, or deleted.
7. Re-read the written `.secret` files, validate format with `parseEncryptedEnv`, confirm 3 recovery slots, decrypt again and compare to original bytes, and confirm the ignore lines.
8. Print metadata only: created `.secret` paths/sizes/format/slots, the recovery-file path, and a reminder to back it up.

### `unlock`

1. Discover present `.secret` files. Fail if none.
2. Parse/decrypt every `.secret` in memory first. A wrong password or corrupt file fails with `Invalid password or corrupted secret file.` and writes nothing.
3. If any matching plaintext exists, fail unless `--overwrite` is passed. The skill asks for explicit approval before passing it; direct CLI behavior silently overwrites, the helper does not.
4. Write all plaintext files atomically with mode `0600`; `.secret` files are left untouched.
5. Verify restored file existence and that `.gitignore` lines are present. Print paths only.

### `recover`

1. Requires `.secret` files with recovery slots and `.env-secret-recovery.json`. If the recovery file is missing, fail and direct the user to restore a backed-up copy or use the manual `forget` workflow.
2. Read one recovery code internally; recover the old password from the first `.secret` using `recoverPasswordFromSecret`; decrypt all `.secret` files with it before writing anything.
3. Re-encrypt all files with the current `ENV_SECRET_PASSWORD` value (which may be the same or a new password), verify round-trip, generate three new codes and new slots.
4. `recover` always replaces `.secret` files and rotates recovery codes, so it requires `--overwrite` after user approval.
5. Write new `.secret` files and a new `.env-secret-recovery.json` atomically; report metadata only.

## Skill and inspector changes

- `SKILL.md`:
  - Ground rules updated: the agent must still never run the interactive CLI `env-secret lock/unlock/forget`, but it may run `auto.mjs` when `ENV_SECRET_PASSWORD` is set. The helper is the only code allowed to touch plaintext for encryption; the agent still must not read or print env files.
  - Lock/unlock/recover workflows: when `ENV_SECRET_PASSWORD` is set, run `auto.mjs` (with `--overwrite` only after explicit approval) and verify with fresh preflight plus `env-secret check`. When it is not set, keep the existing manual handoff as fallback and tell the user how to enable automation without asking for the password in chat.
  - Add explicit rule: never read `.env-secret-recovery.json`; report its path only.
- `inspect.mjs`: report a boolean `passwordEnvSet` (presence only, never the value). No other behavior change.
- `README.md`, `PORTABILITY.md`, `REFERENCE.md`: document automatic mode, how to set `ENV_SECRET_PASSWORD` safely, recovery file handling, CI considerations, updated limitations (env var visible to same-user processes; recovery file must be backed up), and the new helper.
- `selftest.mjs`: extend to assert `passwordEnvSet` is reported as a boolean and never leaks a seeded fake password.

## Error handling and consent rules

- Missing env var: exit 2 with a message naming `ENV_SECRET_PASSWORD` only.
- `env-secret` missing/unresolvable: exit 1 with install guidance; no files touched.
- Wrong password/corrupt `.secret`: package decryption error; no files written.
- Existing `.secret`/recovery file on `lock`, existing plaintext on `unlock`, any `recover`: fail unless `--overwrite`; agent asks the user first.
- Any write/verification failure: stop, report actual error, never claim success.
- No network access is required by the helper; no external services are contacted.

## Tests

Add `auto-selftest.mjs` (assert-based, fake values only) that creates a throwaway project, installs/uses real `env-secret@1.0.1` in the temp project, and checks:

- lock creates valid v2 `.secret` files with 3 slots and recovery file; output never contains fake env values, password, or recovery codes;
- plaintext hashes/mtimes unchanged; `.gitignore` lines present; recovery file exists with restricted mode on POSIX;
- re-lock without `--overwrite` fails and changes nothing; with `--overwrite` rotates recovery codes;
- unlock without `--overwrite` refuses to overwrite existing plaintext; with `--overwrite` restores byte-identical files; `.secret` unchanged;
- wrong password / missing env var fail cleanly and write nothing;
- recover with recovery file and a new env password restores data under the new password and rotates codes;
- unsupported variants are never touched;
- sample output contains no secret values.

Run the helper end-to-end against the real package on this Windows machine and verify all checks pass. Manual fallback commands stay covered by the existing reference evidence.

## Addendum (2026-12-18): local password prompt mode

User requested that invoking the skill ask for the encryption password directly instead of requiring `ENV_SECRET_PASSWORD` or an external TTY. Added `--prompt` to `auto.mjs`:

- Password precedence: a non-empty `ENV_SECRET_PASSWORD` wins; otherwise `--prompt` opens a local masked dialog. The password is never accepted as a CLI argument, never prompted for in chat, never printed/logged/written to disk, and stays in helper memory for the run.
- Prompt implementations: Windows PowerShell WinForms masked form; macOS `osascript` hidden-answer dialog; Linux `zenity --password` or `kdialog --password`. Missing prompt tool or cancellation exits 2 with static error messages; an empty entry exits 2 with `Password must not be empty.`
- `--prompt` combines with `--overwrite` in any order; usage string is `Usage: node auto.mjs <lock|unlock|recover> [--overwrite] [--prompt]`.
- Skill workflows use `--prompt` by default when `passwordEnvSet` is false; manual interactive CLI handoff remains only when no local password dialog is available (chat-only/headless surfaces).
- Self-test covers flag parsing/precedence (`--overwrite --prompt` with env password set, no dialog) and usage rejection; the interactive dialog is documented as manually verified.
