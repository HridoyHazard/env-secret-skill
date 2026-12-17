# Automated env-secret Lock Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add `auto.mjs` so the env-encryption skill can lock, unlock, and recover `.env`/`.env.local` using only the official `env-secret` package when `ENV_SECRET_PASSWORD` is set, with no manual terminal prompt and no printed recovery codes.

**Architecture:** `auto.mjs` runs from the target project root, resolves the project-local `env-secret`, and calls its official programmatic API for every crypto and recovery operation. It reads the password only from `ENV_SECRET_PASSWORD`, writes only metadata to stdout, saves the three recovery codes to a gitignored `.env-secret-recovery.json`, and gates destructive replacements behind `--overwrite`.

**Tech Stack:** Node.js >= 20 ESM (`.mjs`), official `env-secret@1.0.1` programmatic API, Node built-ins for orchestration only.

**Spec:** `docs/superpowers/specs/2026-12-17-automated-env-lock-design.md`

## Global Constraints

- Use only official `env-secret` functions/CLI for encryption, decryption, format parsing, and recovery slots; never reimplement cryptography, never use another package, never add runtime dependencies to the skill.
- Never print, log, return, or place in errors: env file contents, `ENV_SECRET_PASSWORD`, or recovery codes. `auto.mjs` may read the env files and recovery file internally; the agent and docs must not.
- Password source is `ENV_SECRET_PASSWORD` only. Missing or empty string: exit 2, name only the variable, touch no files. Never accept password as an argument or prompt.
- Supported files are exactly `.env` <-> `.env.secret` and `.env.local` <-> `.env.local.secret`. Leave all other `.env.*` variants untouched.
- Never delete, rename, or modify plaintext files during `lock`; never overwrite existing `.secret` or plaintext targets unless `--overwrite` is passed; `recover` always requires `--overwrite`.
- Runs from the target project root and resolves `env-secret` from that project (never from the skill folder). Requires Node.js >= 20.
- Per-file atomic writes: temp file in the same directory with mode `0600`, fsync, rename. Windows mode bits are nominal.
- `.gitignore` edits only append the exact trimmed lines `.env`, `.env.local`, `.env-secret-recovery.json` when absent; preserve all existing content.
- Recovery file: `.env-secret-recovery.json` at project root, JSON `{ version: 1, createdAt: ISO-8601, codes: [3 unique envsecret-... strings] }`, mode `0600` on POSIX. Agent reports its path only and never reads it.
- Never stage or commit for the user, never rewrite Git history, never push fixture secrets or temp projects. Only the completed skill changes go to the repo remote.
- All test output must avoid fixture values, test passwords, and recovery codes; only fake values may be used in tests.
- Installed global copies to sync at the end: `~/.config/opencode/skills/env-encryption`, `~/.claude/skills/env-encryption`, `~/.codex/skills/env-encryption`, `~/.agents/skills/env-encryption`.

## Review Focus

- Empty `ENV_SECRET_PASSWORD=""` must be treated as missing before any file work. Pinned in Task 2 test 1.
- An existing `.env-secret-recovery.json` with no `.secret` target must block `lock` without `--overwrite` and stay untouched. Pinned in Task 2 test 3.
- Existing `.gitignore` content without a trailing newline must be preserved when appending the three exact lines. Pinned in Task 2 test 4.
- A corrupt second `.secret` must make `unlock --overwrite` fail with zero plaintext written. Pinned in Task 3 test 3.
- A malformed `.env-secret-recovery.json` must make `recover --overwrite` fail without changing `.secret` or the recovery file. Pinned in Task 4 test 3.

## File Structure

- `inspect.mjs` — modify: add `passwordEnvSet` boolean (presence only).
- `selftest.mjs` — modify: assert `passwordEnvSet` true/false and no password leak.
- `auto.mjs` — create: CLI helper for `lock`, `unlock`, `recover`.
- `auto-selftest.mjs` — create: end-to-end assertions against real `env-secret@1.0.1` in a throwaway project.
- `SKILL.md`, `PORTABILITY.md` — modify: agent rules and cross-harness docs.
- `README.md`, `REFERENCE.md` — modify: user guide and verified package/helper reference.
- `docs/superpowers/tdd/2026-12-17-automated-env-lock.tdd.md` — create: TDD evidence report.

---

### Task 1: Preflight password-availability flag

**Files:**
- Modify: `inspect.mjs` (report object near line 176)
- Test: `selftest.mjs`

**Interfaces:**
- Produces: `report.passwordEnvSet: boolean` — `true` only when `process.env.ENV_SECRET_PASSWORD` is a non-empty string; never exposes its value.

- [ ] **Step 1: Extend the failing selftest**

In `selftest.mjs`, add `const PASSWORD_SENTINEL = "FAKE_ENV_SECRET_PASSWORD_SENTINEL_XYZ";` beside `SENTINEL`. Make both existing and new inspector spawns use explicit env. Assertions:

```js
const withoutEnv = spawnSync(process.execPath, [inspectPath], {
  cwd: dir, encoding: "utf8", env: { ...process.env, ENV_SECRET_PASSWORD: "" },
});
assert.equal(withoutEnv.status, 0, withoutEnv.stderr);
assert.equal(JSON.parse(withoutEnv.stdout).passwordEnvSet, false);

const withEnv = spawnSync(process.execPath, [inspectPath], {
  cwd: dir, encoding: "utf8", env: { ...process.env, ENV_SECRET_PASSWORD: PASSWORD_SENTINEL },
});
assert.equal(withEnv.status, 0, withEnv.stderr);
assert.equal(JSON.parse(withEnv.stdout).passwordEnvSet, true);
assert.ok(!withEnv.stdout.includes(PASSWORD_SENTINEL), "inspect leaked password env value");
```

Keep the existing inspector assertions on `withoutEnv.stdout` (or rename consistently).

- [ ] **Step 2: Run the test and confirm RED**

Run: `node selftest.mjs`
Expected: failure on `passwordEnvSet` (undefined instead of false/true).

- [ ] **Step 3: Implement the flag**

In `inspect.mjs`, add `passwordEnvSet` to the top-level report:

```js
const passwordEnvSet =
  typeof process.env.ENV_SECRET_PASSWORD === "string" &&
  process.env.ENV_SECRET_PASSWORD.length > 0;
```

- [ ] **Step 4: Run the test and confirm GREEN**

Run: `node selftest.mjs`
Expected: exit 0 and existing `PASS inspect: ...` line.

- [ ] **Step 5: Commit (include approved spec and this plan)**

```bash
git add docs/superpowers/specs/2026-12-17-automated-env-lock-design.md docs/superpowers/plans/2026-12-17-automated-env-lock.md inspect.mjs selftest.mjs
git commit -m "feat: report ENV_SECRET_PASSWORD availability in preflight"
```

---

### Task 2: `auto.mjs` core and `lock`

**Files:**
- Create: `auto.mjs`
- Create: `auto-selftest.mjs`

**Interfaces:**
- Produces CLI: `node "<skill-dir>/auto.mjs" lock [--overwrite]` (only `lock` initially).
- Produces helper signatures used by Tasks 3-4:
  - `class AutoError extends Error { constructor(message: string, exitCode = 1) }` with `exitCode` property.
  - `loadEnvSecret(root: string): Promise<EnvSecretApi>` — resolves project-local `env-secret` via `createRequire(join(root, "package.json")).resolve("env-secret")` then dynamic `import(pathToFileURL(entry).href)`; failure throws `AutoError("env-secret is not installed in this project. Install it first (for example: npm install --save-dev env-secret).", 1)`.
  - `writeFilesAtomically(entries: { path: string, data: string | Buffer, mode?: number }[]): Promise<void>` — stages every entry as a temp file `.${randomBytes(12).toString("hex")}.env-secret.tmp` in the same directory (`open(..., "wx", mode ?? 0o600)`, write, sync, close), then renames after all staging succeeds; on any error cleans up temps and throws `AutoError("Unable to safely write output file.", 1)`.
  - `ensureIgnoreLines(root: string): Promise<void>` / `hasIgnoreLines(root: string): Promise<boolean>` for exact trimmed lines `.env`, `.env.local`, `.env-secret-recovery.json`; appends missing lines only, adds a leading newline when existing content lacks one, creates `.gitignore` with mode `0644` if absent.
  - `countRecoverySlots(text: string): number` — count of `/^slot[1-3]Data=/gm` matches.
  - `lockFiles(root, api, password, overwrite): Promise<void>`.
- Top-level `main()`: parse args, check Node major >= 20 (`AutoError("Node.js 20 or newer is required.", 1)`), require non-empty `ENV_SECRET_PASSWORD` (`AutoError("Missing ENV_SECRET_PASSWORD. Set it in your environment before running.", 2)`), load API, dispatch. Catch in `main()` prints `Error: ${message}` to stderr (no stack) and sets `process.exitCode` to integer `exitCode` or 1.

- [ ] **Step 1: Write failing `auto-selftest.mjs` lock tests**

Create the script with imports from `node:assert/strict`, `node:child_process`, `node:crypto`, `node:fs/promises`, `node:os`, `node:path`, `node:url`, and this harness:

```js
const PASSWORD = "FAKE_AUTO_PASSWORD_ONE_123";
const WRONG_PASSWORD = "FAKE_AUTO_WRONG_PASSWORD_000";
const NEW_PASSWORD = "FAKE_AUTO_PASSWORD_TWO_456";
const ENV_TEXT = "FAKE_AUTO_ENV_SENTINEL_ALPHA_123\n";
const LOCAL_TEXT = "FAKE_AUTO_LOCAL_SENTINEL_BETA_456\n";
const PROD_TEXT = "FAKE_AUTO_PROD_SENTINEL_GAMMA_789\n";
const RECOVERY_FILE = ".env-secret-recovery.json";
const projectDir = await mkdtemp(join(tmpdir(), "env-encryption-auto-selftest-"));
const emptyDir = await mkdtemp(join(tmpdir(), "env-encryption-auto-missing-"));
const autoPath = join(dirname(fileURLToPath(import.meta.url)), "auto.mjs");

function runAutoAt(cwd, args, password) {
  const env = { ...process.env };
  delete env.ENV_SECRET_PASSWORD;
  if (password !== undefined) env.ENV_SECRET_PASSWORD = password;
  return spawnSync(process.execPath, [autoPath, ...args], { cwd, env, encoding: "utf8" });
}
const runAuto = (args, password) => runAutoAt(projectDir, args, password);
// assertNoLeak(result, codes = []): assert stdout+stderr do not include ENV/LOCAL/PROD text,
// PASSWORD, WRONG_PASSWORD, NEW_PASSWORD, or any code. Never include the forbidden value in messages.
// snap(path): { hash: sha256 hex, mtimeMs }; assertSameSnap(before, after)
// readRecoveryCodes(): parse RECOVERY_FILE; assert version === 1, valid Date.parse(createdAt),
//   3 unique codes matching /^envsecret-[A-Za-z0-9_-]+$/, no env/password text; return codes without printing.
// assertLockedSecret(path): text starts with "ENVHIDE:v2\n", 3 slot[1-3]Data= matches, size > 0.
// install setup: write {"name":"auto-selftest","private":true} package.json, run
//   npm install --save-dev env-secret@1.0.1 --no-audit --no-fund (shell: true on win32) in projectDir;
//   fail with install.stderr if status !== 0. Clean both temp dirs in finally.
// Fixture setup after install: write .env, .env.local, .env.production, and .gitignore = "node_modules\n# keep-me" (no trailing newline).
```

Lock test sequence and assertions inside `try`:

1. Missing and empty env var: `runAuto(["lock"])` and `runAuto(["lock"], "")` each exit 2, stderr matches `/ENV_SECRET_PASSWORD/`, `assertNoLeak`, and no `.env.secret`/`RECOVERY_FILE` exists.
2. Missing project package: write `.env` (`ENV_TEXT`) in `emptyDir`; `runAutoAt(emptyDir, ["lock"], PASSWORD)` exits 1, stderr matches `/env-secret is not installed/`, `assertNoLeak`, `.env` unchanged, no `.env.secret` or `RECOVERY_FILE`.
3. Existing recovery file blocks lock: write `RECOVERY_FILE` in `projectDir` with `{"version":1,"codes":["FAKE_PLACEHOLDER"]}\n`; `runAuto(["lock"], PASSWORD)` exits 1, stderr matches `/--overwrite/`, `assertNoLeak`, recovery text unchanged, no `.env.secret`; then remove the placeholder file.
4. Successful lock: snapshot `.env`/`.env.local`/`.env.production`/`.gitignore`; run `runAuto(["lock"], PASSWORD)`; exit 0. Assert:
   - stdout includes `.env -> .env.secret`, `.env.local -> .env.local.secret`, and `RECOVERY_FILE`; `assertNoLeak(result, codes)` after reading codes.
   - `readRecoveryCodes()` passes; both `.secret` files pass `assertLockedSecret`; no `.env.production.secret`.
   - `.env`, `.env.local`, `.env.production` match their original hash and mtime; `.env.production` never mentioned as encrypted.
   - `.gitignore` preserves `node_modules\n# keep-me\n` prefix and contains exact trimmed lines `.env`, `.env.local`, `RECOVERY_FILE`.
   - POSIX only (`process.platform !== "win32"`): `stat(secret).mode & 0o777 === 0o600` for both `.secret` files and `RECOVERY_FILE`.
5. Second lock without approval: snapshot both `.secret` files and `RECOVERY_FILE`; `runAuto(["lock"], PASSWORD)` exits 1, stderr matches `/--overwrite/`, `assertNoLeak(..., codes1)`, snapshots unchanged.
6. Re-lock with `--overwrite`: run `runAuto(["lock", "--overwrite"], PASSWORD)` exits 0; `codes2 = await readRecoveryCodes()`; assert no code in `codes2` is in `codes1`; `assertNoLeak(result, [...codes1, ...codes2])`; `.secret` and recovery hashes changed; plaintext snapshots still unchanged.

Finally write `PASS auto lock: lock, gates, recovery file, no leaks` and exit 0; cleanup in `finally`.

- [ ] **Step 2: Run the test and confirm RED**

Run: `node auto-selftest.mjs`
Expected: failure because `auto.mjs` does not exist (or first lock assertion fails). Network/registry is needed for the one-time temp install.

- [ ] **Step 3: Implement `auto.mjs` with `lockFiles`**

Use the signatures above. `parseArgs(argv)` accepts exactly `["lock"]` or `["lock", "--overwrite"]` in this task; anything else throws `AutoError("Usage: node auto.mjs <lock|unlock|recover> [--overwrite]", 2)`. `lockFiles` order:

1. Discover present sources in `ENV_FILES = [".env", ".env.local"]` using `access`/existence; if none, throw `AutoError("No .env or .env.local file found.", 1)`.
2. Existing-target gate: collect `secretName(source)` for present sources plus `RECOVERY_FILE` that already exist; if non-empty and `!overwrite`, throw `AutoError(\`Existing ${existing.join(", ")} would be replaced. Re-run with --overwrite only after explicit approval.\`, 1)`.
3. For each source: `readFile` raw Buffer, `api.encryptEnv(value, password)`, confirm `(await api.decryptEnv(secret, password)).equals(value)` or throw `AutoError("Encryption verification failed.", 1)`. Keep values and secrets in memory.
4. `codes = [...api.generateRecoveryCodes()]`; build `.secret` outputs with `await api.attachRecoverySlots(secret, password, codes)` once per source (same codes array); append recovery output `{ path: join(root, RECOVERY_FILE), data: JSON.stringify({ version: 1, createdAt: new Date().toISOString(), codes }, null, 2) + "\n" }`.
5. `await ensureIgnoreLines(root)` before writing secrets.
6. `await writeFilesAtomically(outputs)`.
7. Verify after write for each source: re-read `.secret`, `api.parseEncryptedEnv(text)` has `version === 2`, `countRecoverySlots(text) === 3`, `(await api.decryptEnv(text, password)).equals(value)`; `hasIgnoreLines(root)` true. On failure throw `AutoError(\`Verification failed for ${secretName}.\`, 1)` (or `.gitignore` message).
8. Print metadata only:
   - `Locked ${name} -> ${secretName} (v2, 3 recovery slots, ${size} bytes)` per file
   - `Recovery codes saved to ${RECOVERY_FILE} (back it up; do not commit; do not read it in chat).`

- [ ] **Step 4: Run the test and confirm GREEN**

Run: `node auto-selftest.mjs`
Expected: exit 0 and `PASS auto lock: ...`; `node selftest.mjs` still passes.

- [ ] **Step 5: Commit**

```bash
git add auto.mjs auto-selftest.mjs
git commit -m "feat: add automated lock helper with recovery file"
```

---

### Task 3: Automated `unlock`

**Files:**
- Modify: `auto.mjs`
- Modify: `auto-selftest.mjs`

**Interfaces:**
- Produces CLI: `node "<skill-dir>/auto.mjs" unlock [--overwrite]`.
- Produces `unlockFiles(root, api, password, overwrite): Promise<void>`.
- `parseArgs` accepts `lock` and `unlock`, each with optional `--overwrite`.

- [ ] **Step 1: Extend `auto-selftest.mjs` with failing unlock tests**

Append after Task 2 re-lock (state: plaintext fixtures original, `.secret` and recovery file from `codes2`). Assertions:

1. Wrong password writes nothing: remove `.env` and `.env.local`; snapshot `.secret` files and recovery; run `runAuto(["unlock"], WRONG_PASSWORD)`; exit 1, stderr matches `/Invalid password or corrupted secret file\./`, `assertNoLeak(..., codes2)`, no `.env`/`.env.local` created, snapshots unchanged. Then `runAuto(["unlock"], PASSWORD)` exits 0, both plaintext files equal `ENV_TEXT`/`LOCAL_TEXT`, stdout mentions both restored files, `assertNoLeak(..., codes2)`, `.secret` snapshots (hash and mtime) unchanged, recovery hash unchanged.
2. Overwrite gate: write `ENV_TEXT` replacement `"FAKE_CONFLICT_SENTINEL\n"` to `.env`; run `runAuto(["unlock"], PASSWORD)`; exit 1, stderr matches `/--overwrite/`, no leak including conflict sentinel, `.env` still holds the conflict text, `.secret` snapshots unchanged. Then `runAuto(["unlock", "--overwrite"], PASSWORD)` exits 0, `.env` and `.env.local` restored exactly, `assertNoLeak`, `.secret` snapshots unchanged.
3. Corrupt second secret: save `localSecretBytes = await readFile(join(projectDir, ".env.local.secret"))`; remove both plaintext files; overwrite `.env.local.secret` with `"NOT_AN_ENVHIDE_FILE\n"`; snapshot `.env.secret`; run `runAuto(["unlock", "--overwrite"], PASSWORD)`; exit 1, stderr matches `/Invalid password or corrupted secret file\./`, `assertNoLeak`, `.env` and `.env.local` absent, `.env.secret` snapshot unchanged. Restore `.env.local.secret` with `localSecretBytes`; run `runAuto(["unlock"], PASSWORD)` exits 0 and restores both plaintext fixtures (leaves state ready for Task 4). `.env.production` still matches original snapshot.
4. Update final PASS text to `PASS auto lock+unlock: gates, corrupt secret, no leaks`.

- [ ] **Step 2: Run the test and confirm RED**

Run: `node auto-selftest.mjs`
Expected: failure at the first unlock invocation (usage error because `unlock` is not accepted yet).

- [ ] **Step 3: Implement `unlockFiles` and dispatch**

`unlockFiles` order:

1. Discover present targets in `ENV_FILES` whose `secretName` exists; if none throw `AutoError("No .env.secret or .env.local.secret file found.", 1)`.
2. For every present `.secret`, read raw bytes and `decryptEnv(bytes, password)`; let `DecryptionError`/`EnvHideError` propagate unchanged (prints package message, no writes). Keep decrypted Buffers in memory.
3. Conflict gate: list plaintext names that already exist; if non-empty and `!overwrite`, throw `AutoError(\`Existing ${conflicts.join(", ")} would be overwritten. Re-run with --overwrite only after explicit approval.\`, 1)`.
4. `await ensureIgnoreLines(root)`; `await writeFilesAtomically(decrypted.map(({ name, value }) => ({ path: join(root, name), data: value })))` (default mode `0600`).
5. Verify each restored file: re-read and `Buffer.equals(value)`; `hasIgnoreLines(root)` true; else throw `AutoError(\`Verification failed for ${name}.\`, 1)`.
6. Print only `Restored ${name} (${value.length} bytes)` per file.

Extend `parseArgs` so both `lock` and `unlock` accept optional single `--overwrite`; keep usage error exit 2. Never modify `.secret` files in unlock.

- [ ] **Step 4: Run the test and confirm GREEN**

Run: `node auto-selftest.mjs`
Expected: exit 0 with the updated PASS line.

- [ ] **Step 5: Commit**

```bash
git add auto.mjs auto-selftest.mjs
git commit -m "feat: add automated unlock helper"
```

---

### Task 4: Automated `recover`

**Files:**
- Modify: `auto.mjs`
- Modify: `auto-selftest.mjs`

**Interfaces:**
- Produces CLI: `node "<skill-dir>/auto.mjs" recover --overwrite` (`recover` without `--overwrite` fails the gate).
- Produces `readRecoveryFile(root): Promise<{ version: 1, createdAt?: string, codes: string[] }>` and `recoverFiles(root, api, password, overwrite): Promise<void>`.
- Complete `parseArgs` command set: `lock`, `unlock`, `recover`.

- [ ] **Step 1: Extend `auto-selftest.mjs` with failing recover tests**

Append after Task 3 (state: plaintext original, `.secret` from `codes2`, recovery file `codes2`, `PASSWORD` still valid). Assertions:

1. Gate: snapshot both `.secret` files and `RECOVERY_FILE`; `runAuto(["recover"], NEW_PASSWORD)` exits 1, stderr matches `/--overwrite/`, `assertNoLeak(..., codes2)`, snapshots unchanged.
2. Missing recovery file: save recovery text; `unlink(RECOVERY_FILE)`; `runAuto(["recover", "--overwrite"], NEW_PASSWORD)` exits 1, stderr matches `/\.env-secret-recovery\.json/`, `assertNoLeak`, secrets unchanged, recovery file not recreated.
3. Malformed recovery file: write `{"version":1,"codes":["FAKE_RECOVERY_PLACEHOLDER_ONLY"]}\n`; `runAuto(["recover", "--overwrite"], NEW_PASSWORD)` exits 1, stderr matches `/\.env-secret-recovery\.json/`, `assertNoLeak`, secrets and recovery file text unchanged. Restore original recovery text.
4. Successful recovery: snapshot secrets; run `runAuto(["recover", "--overwrite"], NEW_PASSWORD)`; exit 0. `codes3 = await readRecoveryCodes()`; no code overlap with `codes2`; `assertNoLeak(result, [...codes2, ...codes3])`; stdout includes both `.secret` names and `RECOVERY_FILE`. Both `.secret` files changed hash, still `ENVHIDE:v2` with 3 slots; `.gitignore` still has exact three lines; `.env.production` snapshot still unchanged; POSIX modes `0600` on secrets and recovery. Result message: `Recovery codes saved to .env-secret-recovery.json ...`.
5. New password works, old fails: remove plaintext files if present; snapshot `.secret` hashes/mtimes; run `runAuto(["unlock"], PASSWORD)`; exit 1, stderr matches `/Invalid password or corrupted secret file\./`, no leak, no plaintext written, snapshots unchanged. Run `runAuto(["unlock"], NEW_PASSWORD)`; exit 0, restores exactly `ENV_TEXT`/`LOCAL_TEXT`, `assertNoLeak(..., [...codes2, ...codes3])`, `.secret` snapshots unchanged.
6. Update final PASS text to `PASS auto: lock, unlock, recover; gates, rotation, no secret leaks`.

- [ ] **Step 2: Run the test and confirm RED**

Run: `node auto-selftest.mjs`
Expected: failure at the first recover invocation (usage error because `recover` is not accepted yet).

- [ ] **Step 3: Implement recovery support**

`readRecoveryFile(root)` reads `join(root, RECOVERY_FILE)`, parses JSON, and requires `version === 1`, array of exactly 3 unique non-empty string codes; on any read/parse/shape failure throw `AutoError("Recovery file .env-secret-recovery.json is missing or invalid. Restore a backed-up copy or use the manual env-secret forget workflow.", 1)`. Never print codes.

`recoverFiles(root, api, password, overwrite)` order:

1. If `!overwrite`, throw `AutoError("recover replaces encrypted files and recovery codes. Re-run with --overwrite only after explicit approval.", 1)` before any file reads.
2. Discover present `.secret` targets; none -> `AutoError("No .env.secret or .env.local.secret file found.", 1)`.
3. Read recovery JSON; read `sources[0]` `.secret` as text; require `countRecoverySlots(text) === 3`, else throw `AutoError(\`${secretName(sources[0])} has no recovery slots; recovery is impossible from it.\`, 1)`.
4. `oldPassword = await api.recoverPasswordFromSecret(firstText, recovery.codes[0])` (let package errors propagate with safe message).
5. Decrypt every present `.secret` with `oldPassword` into Buffers before writing anything.
6. For each Buffer: `api.encryptEnv(value, password)` + decrypt-compare verify; collect. Generate `codes = [...api.generateRecoveryCodes()]`; attach slots once per source with the same codes; build recovery JSON output same format as lock.
7. `await ensureIgnoreLines(root)`; `await writeFilesAtomically(outputs)`.
8. Verify every written `.secret` (v2, 3 slots, decrypt with `password` equals original value), recovery file parses with 3 valid unique codes, `hasIgnoreLines(root)` true; failures throw `AutoError(\`Verification failed for <file>.\`, 1)`.
9. Print `Rotated ${secretName} (v2, 3 recovery slots, ${size} bytes)` per file and the same recovery-file backup line as lock. Never print codes.

Extend `parseArgs` to accept `recover` (optional `--overwrite` token recognized; absence handled by step 1). Keep usage error exit 2 for unknown commands/flags. `main()` dispatches all three commands.

- [ ] **Step 4: Run the test and confirm GREEN**

Run: `node auto-selftest.mjs`
Expected: exit 0 with the final PASS line. Also run `node selftest.mjs` (still passes).

- [ ] **Step 5: Commit**

```bash
git add auto.mjs auto-selftest.mjs
git commit -m "feat: add automated recovery helper"
```

---

### Task 5: Update `SKILL.md` and `PORTABILITY.md`

**Files:**
- Modify: `SKILL.md`
- Modify: `PORTABILITY.md`

- [ ] **Step 1: Update `SKILL.md`**

1. Rewrite Ground rules 1-6 so they state:
   - Agent never reads/prints env contents and never reads `.env-secret-recovery.json`; only `inspect.mjs`, `auto.mjs`, and official package internals may read env/secret files.
   - Agent never runs interactive `env-secret lock|unlock|forget`. When preflight `passwordEnvSet` is true, run `auto.mjs`; when false, hand the exact interactive command to the user and wait. Never ask for the password in chat or set/pass a secret value.
   - Agent never prints/captures/stores passwords or recovery codes; only `auto.mjs` reads `ENV_SECRET_PASSWORD` and writes recovery codes to `.env-secret-recovery.json`; report path only.
   - Never overwrite without consent; `auto.mjs` requires `--overwrite` for existing `.secret`/recovery file, existing plaintext at unlock, and always for recover; get explicit user approval before passing `--overwrite`.
   - Never delete/rename plaintext automatically.
   - Never change Git history, stage/commit, or hand-edit `.gitignore` without approval; `env-secret init` and `auto.mjs` may append only the exact documented `.gitignore` lines; never stage/commit `.env-secret-recovery.json`.
   Keep rules 7-8 (stop on failure; never send env contents to external service/log/AI).
2. Add an `## Automated mode (auto.mjs)` section before Step 0 documenting:
   - Usage from project root: `node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite]`.
   - Reads password only from `ENV_SECRET_PASSWORD`; empty/missing fails with exit 2; uses project-local `env-secret`'s official programmatic API for all crypto and recovery; writes outputs atomically.
   - Recovery file format/location `.env-secret-recovery.json`, gitignored by helper, mode `0600` POSIX / nominal Windows; plaintext codes on disk; user must back it up to a password manager; never commit/read/print; losing both password and recovery codes/file makes decryption impossible.
   - `recover` re-encrypts with the current `ENV_SECRET_PASSWORD` value as the new password, requires `--overwrite` plus recovery file; if missing/invalid, restore backup to project root or use manual `forget` with a backed-up code.
   - Never run `auto.mjs` for check/status; never ask user to paste env var value; if `env-secret` is missing, helper exits 1 and the agent installs it per package-manager table first.
3. Update Step 0 key-fields paragraph to include `passwordEnvSet` (presence-only boolean; true does not prove password correctness) and never dump raw JSON.
4. Update Lock workflow:
   - Step 7 warning covers existing `.secret` files or `.env-secret-recovery.json`; replacement rotates recovery codes.
   - Replace single handoff with branch: if `passwordEnvSet` true, run `node "<skill-dir>/auto.mjs" lock` (add `--overwrite` only after explicit approval from step 7); if it fails, report actual error and stop, or ask approval when it says `--overwrite` is required. If false, keep existing manual handoff (`<cli> lock`) and wait for confirmation; optionally mention the user can set `ENV_SECRET_PASSWORD` in their own environment to enable automation next time.
   - Verification (fresh preflight + `<cli> check`) applies to both modes; auto mode additionally expects `.env-secret-recovery.json` to exist (path only) and helper success message; report helper metadata, `.secret` paths, plaintext remains, Git commands to run (never include recovery file), and recovery backup reminder (manual: codes exist only in password manager; auto: file is the only saved copy).
5. Update Unlock workflow:
   - Keep data-loss gate. Branch at handoff: if `passwordEnvSet` true, run `node "<skill-dir>/auto.mjs" unlock` or `unlock --overwrite` only after explicit approval of which plaintext files would be overwritten; verify fresh preflight + `<cli> check`, plaintext exists, `.secret` unchanged, no contents shown. If false, keep manual `<cli> unlock` handoff/confirmation.
   - Wrong-password text applies to both; no files written.
6. Update Recover workflow:
   - Keep slot check (recovery impossible if no slots).
   - If `passwordEnvSet` true: explain `recover` re-encrypts with the current `ENV_SECRET_PASSWORD` as the new password, replaces all `.secret` files, and rotates the recovery file; get explicit approval; run `node "<skill-dir>/auto.mjs" recover --overwrite`. If helper reports missing/invalid recovery file, either restore a backed-up copy to `.env-secret-recovery.json` (if user has it) or use manual `forget` handoff with a backed-up recovery code; never ask for the code in chat.
   - If false: keep manual `forget` handoff, including the `*` prompt quirk.
   - Verification: fresh preflight (`v2`, 3 slots) + `<cli> check`; auto mode also confirm recovery file backup is user's responsibility (do not read it). Old password/codes no longer work; old Git copies may still decrypt if secrets were exposed.
7. Update Status workflow:
   - Report `passwordEnvSet` as "automatic mode available/not available"; never claim it means the password is correct. Still never run `lock`/`unlock`/`forget`/`auto.mjs` in status.
8. Update Error handling table with rows:
   - `Missing ENV_SECRET_PASSWORD.` (exit 2): unset/empty env var; user must set it in their own environment or CI secret and restart; never ask for value; or use manual handoff.
   - `env-secret is not installed in this project...` (exit 1): install per table.
   - `Existing ... would be replaced/overwritten. Re-run with --overwrite...` (exit 1): ask explicit approval or use manual handoff; never pass flag unilaterally.
   - `recover replaces ... Re-run with --overwrite...` (exit 1): get approval; run with `--overwrite`.
   - `Recovery file .env-secret-recovery.json is missing or invalid...` (exit 1): restore backed-up copy or use manual `forget` with backed-up code.
   - `Node.js 20 or newer is required.` (exit 1): upgrade Node.
9. Update Limitations:
   - Add `ENV_SECRET_PASSWORD` is visible to same-user processes/child processes and CI; not stored by env-secret or auto.mjs; user sets/rotates it outside chat.
   - Add `.env-secret-recovery.json` contains all 3 recovery codes in plaintext on disk (not encrypted); only filesystem permissions and `.gitignore` protect it; back it up, never commit/share/paste; on Windows mode bits nominal.
   - Qualify password/recovery statements: env-secret stores neither; auto mode's recovery file stores codes only; losing both env password and recovery file/codes is unrecoverable; `recover` uses the current environment password value.
10. Keep manual-mode CLI behavior, package manager table, exact supported files, and `<cli> check` facts intact.

- [ ] **Step 2: Update `PORTABILITY.md`**

Add/adjust:
- Requirements: manual mode needs real TTY; full automation needs `ENV_SECRET_PASSWORD` set in the user's environment/CI secret (visible to agent shell), env-secret installed in project (agent handles install), and agent shell/file access. `auto.mjs` saves recovery codes to gitignored `.env-secret-recovery.json`; back it up; never paste env var/codes into chat.
- Add short `## Automatic mode` section before manual mode: when `ENV_SECRET_PASSWORD` is set, agent runs `node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite]`, official package still performs crypto, helper never prints secrets, `--overwrite` only after approval; when unset, manual mode below. Chat-only surfaces always use manual mode.
- Update "What works everywhere" to note automation availability depends on env var reaching the agent shell; no vendor-specific keychain/config.
- Remove/qualify any claim that a real terminal is always required (it is for manual CLI commands).

- [ ] **Step 3: Review and commit**

Check both files for stale statements (e.g., "agent never runs" without "interactive", "recovery codes shown only once and no file"). Run `node selftest.mjs` to confirm scripts unaffected. Commit:

```bash
git add SKILL.md PORTABILITY.md
git commit -m "docs: document automated env lock mode in skill and portability guide"
```

---

### Task 6: Update `README.md` and `REFERENCE.md`

**Files:**
- Modify: `README.md`
- Modify: `REFERENCE.md`

- [ ] **Step 1: Update `README.md`**

1. Intro / "What it does": add automatic mode. When `ENV_SECRET_PASSWORD` is set, agent installs/prepares project then runs `node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite]`; recovery codes are saved to `.env-secret-recovery.json` (gitignored, user must back up; agent never reads/prints it). Manual handoff still applies when env var is unset.
2. Requirements: Node 20+, Git recommended; `ENV_SECRET_PASSWORD` in user's shell/system env or CI secret for automatic mode (never in chat); real interactive terminal only for manual mode `lock`/`unlock`/`forget`; agent with shell/file access for full workflow. Keep note no global env-secret install needed.
3. Add an `Automatic mode` section (and TOC entry) covering:
   - How to enable/disable (set env var before starting agent in project; unset/empty falls back to manual); env var is inherited by agent shell, not printed; is visible to same-user processes; never paste value in chat; for CI/agent sessions use secret store.
   - Helper usage syntax and cwd; it resolves project-local `env-secret` and uses official programmatic API only.
   - Recovery file rules: `.env-secret-recovery.json` contains version, createdAt, 3 `envsecret-...` codes; gitignored by helper, mode `0600` POSIX/nominal Windows; plaintext codes; copy/back up to password manager, restrict access, never commit/share/paste; agent reports path only.
   - Approval gates: `lock` fails if matching `.secret` or recovery file exists; `unlock` fails if matching plaintext exists; `recover` always needs `--overwrite`; user approves before agent passes flag. `lock` leaves plaintext untouched. `unlock` restores from `.secret` without changing them. `recover` needs recovery file, re-encrypts with current env password, rotates recovery file; missing/invalid file -> restore backup or manual `forget`.
   - Verification: agent runs fresh preflight and `env-secret check`; metadata only.
4. Quick start: restructure into automatic and manual paths. Automatic: open project, set env var outside chat, ask skill to lock; agent handles helper, you back up `.env-secret-recovery.json`; commit only `.gitignore` (if changed) and `.secret` files. Manual: preserve existing step-by-step command flow, labeled manual when `ENV_SECRET_PASSWORD` is not set. Label existing example conversation as manual mode; optionally add short auto-mode example (no codes/password). Keep commit commands never including recovery file.
5. Detailed usage: add auto branch to each workflow:
   - Encrypt/lock: step 9 branch auto vs manual; auto mode runs helper instead of handoff, existing-target gate includes recovery file, verification includes recovery file presence (no read) and helper success; report recovery file backup. "What you do" applies to manual; auto mode user only backs up recovery file and optionally commits encrypted files.
   - Decrypt/unlock: auto branch runs helper (or with `--overwrite` after approval), still gates existing plaintext; verification same; manual flow preserved.
   - Check status: note preflight reports `passwordEnvSet` (automation availability; not proof password correct).
   - Recover: auto branch uses `auto.mjs recover --overwrite` after approval with current env password as new password, rotates `.secret` + recovery file; missing recovery file -> restore backup/manual forget. Manual `forget` steps preserved with `*` quirk.
6. "How the skill protects you": add auto-mode rules (helper uses official API only; env password never printed; recovery file never read by agent; overwrite gates require explicit approval; no plaintext deletion; no Git staging/commits).
7. "Supported files and package behavior": qualify "There is no key file and no config file; recovery slots live inside each .secret." Add that auto mode's recovery file is a plaintext backup of codes, not a key/config or password; env-secret itself stores none. Keep atomic write/Windows/POSIX facts.
8. Git workflow: explicitly never add `.env-secret-recovery.json`; if `.gitignore` line missing run `auto.mjs` flow or add line with approval; if recovery file was previously committed, treat codes as exposed, remove from index/history with approval, and rotate password/recovery file. Keep commit example without recovery file.
9. Troubleshooting: add rows for missing/empty `ENV_SECRET_PASSWORD` (exit 2), env-secret not installed in project for helper, overwrite/`--overwrite` gate errors, missing/invalid recovery file, wrong password on auto unlock/recover (`Invalid password or corrupted secret file.` writes nothing), Node < 20. Clarify existing TTY error applies to manual mode.
10. Limitations/security model: add env var exposure, recovery file plaintext/permissions/backup, Windows nominal mode, env-secret stores no password/codes while helper stores codes only in recovery file; losing env password + recovery file/codes = unrecoverable; `recover` uses current env password; old Git revisions still expose old `.secret`/slots; direct CLI `lock` still prints codes. Update stale "Password and recovery codes are never stored by env-secret or the skill" to accurate wording.
11. Repository layout: add `auto.mjs` and `auto-selftest.mjs` descriptions. Testing: add `node auto-selftest.mjs` (needs npm/network; installs `env-secret@1.0.1` in throwaway temp project; fake values only; cleans temp dirs; expected PASS `PASS auto: lock, unlock, recover; gates, rotation, no secret leaks`). Update e2e evidence reference remains in REFERENCE.
12. Verify no stale statements remain that automation requires manual terminal or recovery codes never on disk; manual-mode wording clearly scoped.

- [ ] **Step 2: Update `REFERENCE.md`**

1. Intro/command surface: keep verified CLI facts; add note automated mode uses programmatic API via `auto.mjs` (never interactive CLI) and link to new section. Update "Because of the TTY requirement ... agent must never run ..." to "must never run the interactive commands itself; it runs `auto.mjs` when `ENV_SECRET_PASSWORD` is set or hands commands to the human."
2. Rewrite `## Programmatic API (not used by the skill)` into `## Programmatic API (used by auto.mjs)` listing exact exports used and signatures:
   - `encryptEnv(input: string | Buffer, password: string): Promise<string>` returns `ENVHIDE:v2` without slots; `decryptEnv(encrypted: string | Buffer, password: string): Promise<Buffer>` handles v1/v2 and throws `DecryptionError`; `parseEncryptedEnv(encrypted): EncryptedEnv` validates format/fields/slots; `generateRecoveryCodes(): readonly string[]`; `attachRecoverySlots(secret, password, codes): Promise<string>` appends recovery vault (each call creates fresh salts; official CLI and helper call per file with same codes); `recoverPasswordFromSecret(secret, code): Promise<string>`; `EnvHideError`/`DecryptionError` with `exitCode`. State all crypto/recovery still inside official package; helper adds orchestration only.
3. Add `## Automation helper (auto.mjs)` section documenting:
   - CLI syntax, cwd, Node >= 20, project-local resolution via `createRequire(join(root, "package.json"))`, official API only.
   - Password `ENV_SECRET_PASSWORD`, missing/empty exit 2 message; never arg/prompt.
   - `.env-secret-recovery.json` shape, atomic `0600` writes, gitignore exact lines, never printed, agent never reads.
   - Per-command behavior and gates: lock (encrypt+verify before write, existing target/recovery gate, attach same 3 codes, verify written v2/3 slots/decrypt-equals original & ignore lines, plaintext untouched), unlock (decrypt all before write, conflict gate, verify restored bytes & ignore lines, `.secret` untouched), recover (requires `--overwrite`, first `.secret` slots + recovery file, recover old password, decrypt all, re-encrypt with current env password + verify, new codes/slots/recovery file, verify, old password/codes revoked for new files).
   - Exact helper messages/exit codes table (or add to error table): Missing env 2; Node 20 1; env-secret missing 1; No .env... 1; No .env.secret... 1; Existing ... replaced/overwritten 1; recover requires --overwrite 1; recovery file missing/invalid 1; first secret no slots 1; encryption/verification failed 1.
   - Sanitized output formats: lock line, restored line, rotated line, recovery backup line; errors only via stderr `Error: ...`.
4. Update "Exact error messages and exit codes" table with helper errors or reference new helper table. Keep CLI table intact.
5. Update "Test evidence": after implementation, add actual `node auto-selftest.mjs` observed result (PASS line, test scope; do not invent pass counts). Keep existing CLI 57/57 evidence labeled manual CLI PTY test.
6. Update "Security model and limits": env password exists in user process env/CI secret (visible to same-user processes), not stored on disk by helper; recovery codes stored only in gitignored plaintext recovery file in auto mode (0600 POSIX/nominal Windows), never printed by helper, user must back up/protect; CLI mode still prints codes once / no recovery file; losing env password + recovery file/codes unrecoverable; recovery file/codes can reset password for copied `.secret` (rotate secrets if exposed); old Git revisions retain old slots.

- [ ] **Step 3: Verify and commit**

Run:
```bash
node selftest.mjs
node auto-selftest.mjs
```
Expected: both exit 0 with PASS messages. Search `README.md`, `REFERENCE.md`, `SKILL.md`, `PORTABILITY.md` for stale claims ("never run", "recovery codes.*only", "shown once" where it implies no file, "no separate recovery file", "no recovery file", "never stores" unqualified) and fix any contradictions. Commit:

```bash
git add README.md REFERENCE.md
git commit -m "docs: update README and reference for automated env lock mode"
```

---

### Task 7: TDD evidence, sync installed copies, verify, push

**Files:**
- Create: `docs/superpowers/tdd/2026-12-17-automated-env-lock.tdd.md`
- Sync runtime files repo -> four global skill copies (`SKILL.md`, `PORTABILITY.md`, `REFERENCE.md`, `inspect.mjs`, `selftest.mjs`, `auto.mjs`, `auto-selftest.mjs`).

- [ ] **Step 1: Write TDD evidence report**

Create `docs/superpowers/tdd/2026-12-17-automated-env-lock.tdd.md` with:
- Source spec path and link to plan.
- User journeys: (1) agent locks env files automatically when `ENV_SECRET_PASSWORD` is set and reports recovery file path without leaking secrets; (2) agent restores env files without overwriting existing plaintext without approval; (3) user recovers forgotten password with backup recovery file and new env password; (4) when env var is unset, skill falls back to manual handoff.
- Task report table: Task 1-4 with actual commands run, RED failure excerpt and GREEN pass excerpt observed during this implementation (copy real output only), what each test guarantees.
- Test specification table mapping guarantees to `selftest.mjs` and `auto-selftest.mjs` test cases/commands, type (unit/e2e), result PASS, evidence.
- Coverage/known gaps: no coverage instrumentation configured (assert-based scripts, not a coverage-instrumented suite); tests require npm network for temp `env-secret@1.0.1` install; POSIX mode checks skipped on Windows (documented nominal mode); commit SHA/merge evidence note.
- Do not include any test passwords/codes? The report should not include fixture values either; just test names/results. Avoid pasting stdout that includes nothing sensitive; helper outputs have only paths/metadata. Safe.

- [ ] **Step 2: Commit evidence report**

```bash
git add docs/superpowers/tdd/2026-12-17-automated-env-lock.tdd.md
git commit -m "docs: add TDD evidence for automated env lock"
```

- [ ] **Step 3: Final verification before sync/push**

Run from repo root:
```bash
node selftest.mjs
node auto-selftest.mjs
git status --short
```
Expected: both tests exit 0 with PASS lines; working tree clean. If any fail, stop and fix before continuing.

- [ ] **Step 4: Sync runtime files to installed global copies**

Copy exact files `SKILL.md`, `PORTABILITY.md`, `REFERENCE.md`, `inspect.mjs`, `selftest.mjs`, `auto.mjs`, `auto-selftest.mjs` from `D:\env secret skill` into each existing folder:
- `C:\Users\Administrator\.config\opencode\skills\env-encryption\`
- `C:\Users\Administrator\.claude\skills\env-encryption\`
- `C:\Users\Administrator\.codex\skills\env-encryption\`
- `C:\Users\Administrator\.agents\skills\env-encryption\`

Verify each file hash matches the repo copy in all four destinations, and run `node "<global-copy>/selftest.mjs"` from one installed copy (e.g. OpenCode path) to confirm the inspector works there. Do not sync `docs/` or `README.md` (installed copies historically contain only runtime/docs reference files; README stays in repo).

- [ ] **Step 5: Push to remote**

```bash
git push origin main
git status --short
git log --oneline -6
```
Expected: push succeeds, working tree clean, commits visible on origin/main. Never force-push or rewrite history.
