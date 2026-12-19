# env-secret Reference (verified against v1.0.1)

Everything below was verified on 2026-12-17 against the published tarball `env-secret@1.0.1` from the npm registry: metadata, README, and `dist/` source. Test environment: Windows, Node v22.19.0, npm 11.14.1. The npm metadata has no `repository` field, and the package reports version `1.0.0` for its own `version` command even though the installed package is `1.0.1`; `inspect.mjs` reads the real version from `node_modules/env-secret/package.json`.

Package identity: `env-secret`, version 1.0.1, published 2026-09-30, MIT, Node >= 20, dependency `argon2 ^0.41.1`, binary `env-secret` -> `dist/cli.js`.

## Command surface

Run with `npx env-secret <command>` (or the package-manager equivalent in `SKILL.md`). Automatic and prompt modes do not use these interactive commands: `auto.mjs` drives the package's programmatic API with `ENV_SECRET_PASSWORD` or a local `--prompt` dialog; see [Automation helper (auto.mjs)](#automation-helper-automjs).

| Command | Needs TTY? | Behavior |
|---|---|---|
| `init` | No | Appends missing exact `.gitignore` lines `.env` and/or `.env.local`. Preserves existing content. |
| `lock` | Yes | Encrypts present `.env` and/or `.env.local` into matching `.secret` files. Prompts for password twice. Verifies each encryption by decrypting and comparing before writing. Prints three recovery codes once. Leaves plaintext untouched. Ensures ignore lines. |
| `unlock` | Yes | Decrypts present `.secret` files. Prompts for password once. Decrypts all files before writing any. Overwrites existing plaintext without prompting. Leaves `.secret` files in place. |
| `forget` | Yes | Resets the password using one recovery code. Prompts for a recovery code, then a new password twice. Re-encrypts every present `.secret` with new codes. Old recovery codes stop working. |
| `status` | No | Prints plaintext presence, encrypted-file validity, and ignore-rule status. Does not ask for a password or decrypt. |
| `check` | No | Exits 0 only when at least one `.secret` exists, every present `.secret` has a valid format, and both `.env` and `.env.local` are exact lines in `.gitignore`. |
| `version` / `--version` | No | Prints `1.0.0` (hardcoded; not the real installed version). |
| `help` / `--help` | No | Prints usage. |

There is no configuration file, no key file, no flags, and no non-interactive password option. The CLI picks the first non-`--` argument as the command. The CLI never writes a recovery file; `.env-secret-recovery.json` is written only by `auto.mjs` in automatic/prompt mode.

## Supported files

`dist/config/env-files.js`:

```js
export const ENV_FILENAMES = [".env", ".env.local"];
export function secretFilename(name) { return `${name}.secret`; }
```

Only two mappings exist:

- `.env` <-> `.env.secret`
- `.env.local` <-> `.env.local.secret`

`.env.development`, `.env.production`, `.env.test`, `.env.example`, and every other `.env.*` name are unsupported. The skill reports them and never invents a mapping.

## Interactive password prompt

`dist/cli/password.js` uses `readline` on `process.stdin` and throws unless `process.stdin.isTTY`:

```
✗ A TTY is required to enter a password securely.   (exit 2)
```

Echo is masked by a `_writeToOutput` override that writes the real text only when `/password/i` matches, otherwise writes `*`.

- `lock` prompts `Enter password:` and `Confirm password:` (both display).
- `unlock` prompts `Enter password:` (displays).
- `forget` first prompts internally with `Enter recovery code:`, which does **not** match `/password/i`, so the prompt is replaced by a bare `*`. Typing the code works; the next prompts (`Enter new password:`, `Confirm new password:`) display normally.

Because of the TTY requirement and recovery-code output, the agent must never run the interactive commands itself; it uses `auto.mjs` with `ENV_SECRET_PASSWORD` (automatic mode) or `--prompt` (local masked password dialog), or hands the commands to the human when no local prompt is available. Prompt mode needs a desktop session and a supported prompt tool (Windows PowerShell, macOS `osascript`, Linux `zenity`/`kdialog`). If the user cannot use a real terminal or a local dialog, the agent tells them to set `ENV_SECRET_PASSWORD` in the environment it inherits and start a new agent session.

## Source-verified behaviors and quirks

- **Atomic writes**: temp file in the target directory named `.hex.env-secret.tmp`, written with mode `0600`, fsynced, then renamed over the destination. A failure cleans up the temp file and raises `Unable to safely write output file.` File modes are enforced on POSIX; Windows modes are nominal.
- **`lock`**: fails with `No .env or .env.local file found.` if neither plaintext exists. Generates three codes shaped `envsecret-<base64url>`. Attaches all three slots to every `.secret`, so the same codes work for both files. Overwrites existing `.secret` files and replaces recovery codes. Leaves plaintext bytes and mtime untouched.
- **`unlock`**: fails with `No .env.secret or .env.local.secret file found.` if no `.secret` exists. Decrypts every file in memory first; a single failure writes nothing. Then overwrites existing plaintext unconditionally with no prompt and no backup.
- **`forget`**: fails with `Encrypted environment file not found.` if no `.secret` exists. Recovers the old password from the first present `.secret`'s recovery slot. Invalid recovery code raises `Invalid password or corrupted secret file.` and writes nothing. A password mismatch writes nothing. On success, replaces every present `.secret` with new content and new slots.
- **`.gitignore` semantics**: `ensureEnvIgnored`/`ignoredEnvFiles` compare trimmed exact lines (`lines.includes(name)`), not glob behavior. A `.env*` pattern does not satisfy `check` and also causes Git to ignore `.env.secret` and `.env.local.secret`. `init` appends exact lines even when a broader pattern already exists.
- **Postinstall**: `npm install` runs `dist/scripts/postinstall.js`, which calls `ensureEnvIgnored` and appends missing `.env`/`.env.local` lines to the project `.gitignore`.
- **`check`**: no password, no decryption. Validates every present `.secret` with `parseEncryptedEnv`, which checks header and field shapes. `status` shows the same per-file conditions.

## File format

New files use `ENVHIDE:v2` (text, fields in order):

```
ENVHIDE:v2
kdf=argon2id
cipher=aes-256-gcm
memoryCost=131072
timeCost=4
parallelism=1
salt=<base64, 16 bytes>
iv=<base64, 12 bytes>
tag=<base64, 16 bytes>
data=<base64>
```

Derived key is 32 bytes; encryption is AES-256-GCM. Legacy `ENVHIDE:v1` files decrypt with `timeCost=3`, `memoryCost=65536`, `parallelism=1`. KDF parameters are bounded by validation limits (memory 65536-262144, time 3-10, parallelism 1-4); out-of-range values are rejected as invalid.

Recovery slots are appended inside each `.secret` after the main fields. The vault header is `ENVSECRET:recovery:v1` (the header line itself is stripped before appending). Each slot holds `slotN Salt`, `Iv`, `Tag`, `Data` entries derived from the recovery code.

## Programmatic API (used by auto.mjs)

Verified against `dist/index.d.ts` and `dist/core/*.d.ts` in `env-secret@1.0.1`. `auto.mjs` imports only these functions from the project-local package:

- `encryptEnv(input: string | Buffer, password: string): Promise<string>` — returns `ENVHIDE:v2` text without recovery slots.
- `decryptEnv(encrypted: string | Buffer, password: string): Promise<Buffer>` — decrypts `v1` and `v2` values, authenticating `v2` metadata before returning plaintext; throws `DecryptionError` on an invalid password or untrusted input.
- `parseEncryptedEnv(encrypted: string | Buffer): EncryptedEnv` — validates the header (`v1`/`v2`), required fields, field duplicates/ranges, and recovery-slot fields (none, or all three slot sets on `v2`); throws `DecryptionError` on malformed input. Returns the parsed object (`version: 1` with the base fields, or `version: 2` plus `timeCost`, `memoryCost`, `parallelism`).
- `generateRecoveryCodes(): readonly string[]` — generates three unique `envsecret-<base64url>` recovery codes.
- `attachRecoverySlots(secret: string, password: string, codes: readonly string[]): Promise<string>` — appends the shared recovery vault after the main fields. Each call creates fresh salts; the CLI and the helper call it once per `.secret` with the same three codes, so every `.secret` accepts any of them.
- `recoverPasswordFromSecret(secret: string | Buffer, code: string): Promise<string>` — recovers the encryption password from a `.secret`'s recovery vault using one code; a failure reveals no slot information.

Errors: `EnvHideError` is the base class with `readonly exitCode: number` (constructor default 1); `DecryptionError extends EnvHideError` is thrown for an invalid password or untrusted encrypted file. The package also exports `serializeEncryptedEnv`, `createRecoveryVault`, `recoverPassword`, `FORMAT_HEADER`, and the `EncryptedEnv` type; `auto.mjs` does not use them.

All cryptography, format parsing, and recovery handling stay inside the official package. `auto.mjs` adds orchestration only: file selection, approval gates, atomic staged writes for `.secret`/plaintext/recovery outputs, a plain `.gitignore` append, and the plaintext recovery file.

## Git helper (git.mjs)

`git.mjs` lives beside `SKILL.md`. It is orchestration only and never touches cryptography beyond calling the project-local `parseEncryptedEnv` to validate a `.secret` (header-only check if `env-secret` is not installed). File constants and the atomic `.gitignore` update are shared with `auto.mjs` through `common.mjs`, which lives beside them and must be installed together with the scripts.

```bash
node "<skill-dir>/git.mjs" check|commit-push [--message <text>] [--no-push] [--remote <name>] [--allow-stale]
```

- Exit 0 on success, 1 on a blocked or failed step, 2 on bad usage. Errors go to stderr as `Error: <message>`. There is no force flag: `--force` exits 2 with usage.
- `check` is read-only (no `.gitignore` edit, no staging, no commit). It scans the already-staged diff and, when a remote exists, the unpushed commits for the same forbidden files and content patterns, and it does not count untracked plaintext env files that `commit-push` would auto-ignore first — so its verdict matches what `commit-push` would do. It does not fail merely because no remote is configured. `commit-push` runs the same checks, then stages, scans, commits, and pushes.
- Never allowed in a commit or push: plaintext `.env*` files (templates ending `.example`, `.sample`, `.template`, `.dist` are allowed; `.secret` files are allowed), `.env-secret-recovery.json`, and private key files (`*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.jks`, `*.keystore`, `id_rsa`, `id_dsa`, `id_ecdsa`, `id_ed25519`). Paths under `node_modules` are ignored by this rule.
- Content scan (added lines only, `.secret` files skipped; file and rule reported, never the value): private key blocks, AWS access key ids, GitHub tokens, Slack tokens, `envsecret-...` recovery codes, the `ENV_SECRET_PASSWORD` value when set, and any value of 12+ characters taken from a local plaintext env file (plain lowercase words and URLs without credentials are skipped). It runs on content already staged before the helper stages anything, on the full staged diff after staging, and on the commit message before committing.
- Staging uses explicit paths from `git status --porcelain=v1 -z`, in chunks of 100. On any finding the helper unstages exactly the paths it staged in that run; files the user had already staged are left staged.
- After committing it re-scans `HEAD --not --remotes=<remote>` (file names and patch text) so earlier unpushed local commits are covered, runs `git push [-u] <remote> <branch>`, and requires `<remote>/<branch>` to equal `HEAD` afterwards. With `--no-push` the unpushed-history re-scan is skipped; it runs when you actually push.
- Stale detection: a plaintext file whose mtime is more than 2 seconds newer than its `.secret` blocks the run unless `--allow-stale` is passed. `auto.mjs unlock` copies each `.secret` mtime onto the restored plaintext so a fresh unlock is not flagged.
- Tested by `git-selftest.mjs` against a throwaway project with a local bare remote (see README, Testing).

## Automation helper (auto.mjs)

`auto.mjs` lives beside `SKILL.md`. It replaces the interactive CLI for `lock`, `unlock`, and `recover`. When `ENV_SECRET_PASSWORD` is set (preflight `passwordEnvSet: true`), it uses that password. When it is missing or empty, the skill passes `--prompt` and the helper opens a local masked password dialog on the user's desktop; it never prompts in chat and never calls the CLI. If no local prompt is available, the skill falls back to manual CLI handoff.

### Invocation and inputs

```bash
node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite] [--prompt]
```

- Run from the target project root; the helper uses `process.cwd()` as the project root.
- Requires Node.js 20 or newer. Arguments are validated first; the Node.js check runs before any password, package, or file work (failure exits 1, while invalid arguments still exit 2).
- Project root: inside a Git work tree, walks up from the current directory to the repository root and uses the nearest folder containing `.env`, `.env.local`, `.env.local.secret`, or `.env.secret`; otherwise uses the current directory. Prints `Project root: <path>` when it differs.
- With `--prompt` and no `ENV_SECRET_PASSWORD`, `lock` and `recover` ask for the password twice and exit 2 with `Error: Passwords do not match.` on a mismatch; `unlock` asks once.
- Resolves the project-local package with `createRequire(join(root, "package.json"))`, `require.resolve("env-secret")`, and a dynamic `import()` of the resolved entry. It never resolves `env-secret` from the skill folder.
- Password comes from `process.env.ENV_SECRET_PASSWORD` when set (non-empty); it takes precedence over `--prompt`. Otherwise, with `--prompt`, the helper opens a local masked dialog: Windows PowerShell WinForms form, macOS `osascript` hidden-answer dialog, or Linux `zenity --password` / `kdialog --password` (in that order, falling back on `ENOENT` only). The password is read from the dialog's stdout in memory and never printed, logged, written to disk, or placed in chat/arguments. An empty password from the dialog exits 2 with `Error: Password must not be empty.` Prompt cancellation or failure exits 2 with `Error: Password prompt cancelled or unavailable.` (or `Error: Password prompt unavailable. Set ENV_SECRET_PASSWORD or run the interactive CLI in a terminal.` when no prompt tool exists). Missing/empty env var without `--prompt` exits 2 with `Error: Missing ENV_SECRET_PASSWORD. Set it in your environment before running.` before any file is touched.
- Arguments are one of `lock`, `unlock`, `recover`, optionally followed by any order of `--overwrite` and `--prompt` (duplicates rejected). Anything else exits 2 with `Error: Usage: node auto.mjs <lock|unlock|recover> [--overwrite] [--prompt]`.
- Uses only the official programmatic API exports listed above.
- Writes `.secret`, restored plaintext, and `.env-secret-recovery.json` only through staged temp files in the target directory (`.{24 hex}.env-secret.tmp`, mode `0600`), fsync, then rename. On failure it removes staged temps and exits 1 with `Error: Unable to safely write output file.` Windows mode bits are nominal.
- `.gitignore` is not staged: `ensureIgnoreLines` (shared with `git.mjs` through `common.mjs`) appends missing lines with the same atomic temp-fsync-rename replace, preserving existing content and the file's mode (`0644` when creating the file). A failure there surfaces the raw filesystem error via `Error: <message>` with exit 1, not `Unable to safely write output file.`
- Appends only missing exact `.gitignore` lines `.env`, `.env.local`, and `.env-secret-recovery.json` (trimmed line comparison; existing content is preserved; the file is created if absent).

### Recovery file

`.env-secret-recovery.json` at the project root is written by `lock` and `recover`:

```json
{
  "version": 1,
  "createdAt": "2026-12-17T00:00:00.000Z",
  "codes": ["envsecret-...", "envsecret-...", "envsecret-..."]
}
```

- `createdAt` is `new Date().toISOString()`; `codes` are three unique `generateRecoveryCodes()` values stored in plaintext (not encrypted).
- Written atomically with mode `0600` on POSIX; Windows mode bits are nominal.
- `recover` requires valid JSON with `version === 1` and exactly 3 unique non-empty string codes; otherwise it fails before touching files.
- The helper never prints the file contents or codes and prints only its path. The agent must never read it; the user backs it up to a password manager.

### Command behavior

| Command | Steps and gates |
|---|---|
| `lock` | Finds present `.env`/`.env.local` (else `No .env or .env.local file found.`). Gate: if any matching `.secret` or `.env-secret-recovery.json` exists without `--overwrite`, exits 1 listing those files. Encrypts each plaintext with `encryptEnv` and decrypts the result to compare with the original before any write (`Encryption verification failed.` on mismatch). Generates 3 codes once and builds each `.secret` with `attachRecoverySlots(secret, password, codes)`. Ensures ignore lines, then atomically writes all `.secret` files plus the recovery file. Re-reads each `.secret` and checks `parseEncryptedEnv(text).version === 2`, exactly 3 `slotNData=` slots, and decrypt-equals-original (`Verification failed for <file>.`), re-checks ignore lines (`Verification failed for .gitignore.`), then prints results. Plaintext files are never written, renamed, or deleted. |
| `unlock` | Finds present `.secret` files (else `No .env.secret or .env.local.secret file found.`). Decrypts every `.secret` in memory first; a wrong password or corrupt file throws the package's `Invalid password or corrupted secret file.` and nothing is written. Gate: if any restore-target plaintext exists without `--overwrite`, exits 1 listing those files. Ensures ignore lines, atomically writes plaintext, re-reads and compares each restored file byte-for-byte (`Verification failed for <file>.`), re-checks ignore lines. Leaves `.secret` files and the recovery file untouched. |
| `recover` | Requires `--overwrite` before any file read (else exits 1). Finds `.secret` files (else `No .env.secret or .env.local.secret file found.`), validates `.env-secret-recovery.json`, and checks the first `.secret` has 3 recovery slots (else `<secret> has no recovery slots; recovery is impossible from it.`). Recovers the old password with `recoverPasswordFromSecret(firstSecret, codes[0])` and decrypts every `.secret` with it in memory. Encrypts each plaintext value with the current password (`ENV_SECRET_PASSWORD` or the `--prompt` entry) and verifies each round-trip, generates 3 new codes, attaches slots with the new password, then atomically writes all `.secret` files plus the rewritten recovery file. Verifies each `.secret` (v2, 3 slots, decrypt equals original), the rewritten recovery file, and ignore lines. The old password and old codes stop working for the new `.secret` files. |

### Output formats

Success messages go to stdout; errors go to stderr as `Error: <message>`.

| Command | Output |
|---|---|
| `lock` | `Locked .env -> .env.secret (v2, 3 recovery slots, <bytes> bytes)` per file, then `Recovery codes saved to .env-secret-recovery.json (back it up; do not commit; do not read it in chat).` |
| `unlock` | `Restored .env (<bytes> bytes)` per restored file. |
| `recover` | `Rotated .env.secret (v2, 3 recovery slots, <bytes> bytes)` per file, then the same recovery-file line as `lock`. |

The helper prints metadata only: file names, formats, slot counts, byte sizes, and the recovery-file path. It never prints env contents, the password, or any recovery code. A failure's own message goes only to stderr as `Error: <message>`, but `lock` and `unlock` write each per-file success line to stdout before the final `.gitignore` verification, so a late failure there can leave `Locked ...`/`Restored ...` lines on stdout; `recover` buffers its success lines until verification completes.

### Helper errors and exit codes

Every helper error is written to stderr as `Error: <message>`.

| Message | Exit | Trigger |
|---|---|---|
| `Usage: node auto.mjs <lock\|unlock\|recover> [--overwrite] [--prompt]` | 2 | Missing/unknown command or bad/duplicate flags. |
| `Missing ENV_SECRET_PASSWORD. Set it in your environment before running.` | 2 | `ENV_SECRET_PASSWORD` unset or empty without `--prompt`. No files touched. |
| `Password prompt cancelled or unavailable.` | 2 | `--prompt` dialog cancelled or prompt tool failed/absent on this platform. No files touched. |
| `Password prompt unavailable. Set ENV_SECRET_PASSWORD or run the interactive CLI in a terminal.` | 2 | No supported prompt tool found. No files touched. |
| `Password must not be empty.` | 2 | Empty password entered in the `--prompt` dialog. No files touched. |
| `Node.js 20 or newer is required.` | 1 | Node.js major version below 20. |
| `env-secret is not installed in this project. Install it first (for example: npm install --save-dev env-secret).` | 1 | Project-local resolution failed. |
| `No .env or .env.local file found.` | 1 | `lock` with no supported plaintext. |
| `No .env.secret or .env.local.secret file found.` | 1 | `unlock` or `recover` with no supported `.secret`. |
| `Existing <files> would be replaced. Re-run with --overwrite only after explicit approval.` | 1 | `lock` found an existing `.secret` or recovery file without `--overwrite`. |
| `Existing <files> would be overwritten. Re-run with --overwrite only after explicit approval.` | 1 | `unlock` found existing plaintext without `--overwrite`. |
| `recover replaces encrypted files and recovery codes. Re-run with --overwrite only after explicit approval.` | 1 | `recover` without `--overwrite`. |
| `Recovery file .env-secret-recovery.json is missing or invalid. Restore a backed-up copy or use the manual env-secret forget workflow.` | 1 | Recovery file missing, unreadable, or invalid. |
| `<secret> has no recovery slots; recovery is impossible from it.` | 1 | First `.secret` does not have 3 recovery slots. |
| `Encryption verification failed.` | 1 | Encrypt-then-decrypt self-check mismatch. |
| `Verification failed for <file>.` | 1 | Re-read verification failed for a written `.secret`, plaintext, `.gitignore`, or `.env-secret-recovery.json`. |
| `Unable to safely write output file.` | 1 | Staged atomic write of `.secret`, restored plaintext, or the recovery file failed (permissions, disk, rename). |
| `Invalid password or corrupted secret file.` | 1 | Package `DecryptionError` during `unlock`/`recover` (wrong password, wrong codes, corrupt `.secret`). Nothing written. |

Errors raised by the package outside `AutoError` (such as `DecryptionError`) exit 1.

## Exact error messages and exit codes

The table below covers the interactive CLI only; helper messages are in [Helper errors and exit codes](#helper-errors-and-exit-codes). `EnvHideError` defaults to exit 1; argument/usage errors use exit 2.

| Message | Code | Trigger |
|---|---|---|
| `A TTY is required to enter a password securely.` | 2 | Interactive command without a TTY. |
| `Passwords do not match.` | 2 | Confirm mismatch in `lock` or `forget`. |
| `Password must not be empty.` | 2 | Empty password reaches validation. |
| `No .env or .env.local file found.` | 1 | `lock` with no supported plaintext. |
| `No .env.secret or .env.local.secret file found.` | 1 | `unlock` with no supported `.secret`. |
| `Encrypted environment file not found.` | 1 | `forget` with no `.secret`. |
| `Invalid password or corrupted secret file.` | 1 | Wrong password, wrong recovery code, tampered or malformed `.secret`. |
| `Encryption verification failed.` | 1 | Decrypt-and-compare self-check failed during `lock`. |
| `Unable to safely write output file.` | 1 | Atomic write failed (permissions, disk, rename). |
| `Environment configuration check failed.` | 1 | `check` failed its conditions. |
| `Operation failed.` | 1 | Unexpected internal error (stack only printed with `--debug`). |
| `Unknown command: <arg>` | 2 | Unrecognized command. |

## Test evidence

### Shipped self-tests (observed 2026-12-18, Windows, Node v22.19.0)

Both exit 0:

```text
$ node selftest.mjs
PASS inspect: no plaintext leak, metadata, variants, gitignore, readiness

$ node auto-selftest.mjs
PASS auto: lock, unlock, recover; gates, rotation, no secret leaks
```

- `selftest.mjs` verifies the inspector reports metadata, formats, recovery-slot counts, unsupported variants, and Git ignore state without emitting a seeded plaintext sentinel.
- `auto-selftest.mjs` installs `env-secret@1.0.1` from npm into a throwaway temp project (needs npm and network), then drives `auto.mjs` with fake fixture values. It checks:
  - missing or empty `ENV_SECRET_PASSWORD` exits 2 without writing files; unknown flags exit 2 with usage documenting `--prompt`; missing project-local `env-secret` exits 1 without writing files;
  - `lock` gates on existing `.env-secret-recovery.json`, writes `v2` `.secret` files with 3 slots, checks mode `0600` on POSIX only (skipped on Windows), preserves existing `.gitignore` content while appending exact lines, leaves plaintext bytes and mtimes unchanged, ignores unsupported `.env.production`, and emits no fixture values, password, or recovery codes;
  - re-`lock` without `--overwrite` exits 1 and changes nothing; with `--overwrite --prompt` (and `ENV_SECRET_PASSWORD` set, so no dialog opens) it replaces `.secret` files and rotates all recovery codes disjoint from the previous set;
  - `unlock` gates on existing plaintext, writes nothing on wrong password (`Invalid password or corrupted secret file.`), restores byte-identical plaintext and leaves `.secret` files unchanged, and leaks nothing;
  - `recover` requires `--overwrite`, rejects a missing/invalid recovery file, decrypts with the old password, re-encrypts with the current `ENV_SECRET_PASSWORD`, rotates `.secret` files and the recovery file, rejects the old password, replaces all recovery codes, and leaks nothing.
- The interactive `--prompt` dialog itself (WinForms/masked input/output capture) is not automated in the self-test; the test covers flag parsing and env-var precedence only.

### Manual CLI PTY test

Throwaway test project under the system temp directory. Fake values only:
`FAKE_VAL_ENV_ALPHA_12345`, `FAKE_VAL_LOCAL_BETA_67890`, `FAKE_VAL_PROD_GAMMA_24680`.

1. `node selftest.mjs` (shipped with this skill): PASS. Verifies the inspector reports metadata, formats, recovery-slot counts, unsupported variants, and Git ignore state without ever emitting a seeded plaintext sentinel.
2. Manual CLI PTY test driving the actual `dist/cli.js` through a Windows pseudo-terminal (test-only driver using `pywinpty`; not part of the skill): **57/57 checks passed**.

Key results:

| Area | Result |
|---|---|
| `npm install --save-dev env-secret` | Succeeds; postinstall adds `.env` and `.env.local` to `.gitignore`. |
| `init` | Preserved existing `node_modules` and `.env` lines; appended only `.env.local`. |
| Non-TTY `lock` | Exit 2, `A TTY is required to enter a password securely.`, no `.secret` written. |
| `lock` with `.env`, `.env.local`, `.env.production` | Encrypted first two only; 3 unique recovery codes printed; both `.secret` files `ENVHIDE:v2` with 3 slots; password not echoed; no env values in output. |
| Plaintext after `lock` | `.env` and `.env.local` hashes and mtimes unchanged. |
| `check` / `status` | Non-interactive, exit 0, no password prompt, no env values in output. |
| Git | `.env.secret` and `.env.local.secret` added and committed without `-f`; plaintext stayed ignored and untracked. |
| `unlock` after deleting plaintext | Both files restored byte-for-byte (SHA-256 match); `.secret` hashes and mtimes unchanged. |
| Wrong password | Exit 1, `Invalid password or corrupted secret file.`, zero plaintext written, `.secret` unchanged. |
| Existing plaintext at `unlock` | Silently overwritten with decrypted content (confirms the need for the skill's data-loss gate). |
| Invalid recovery code | Exit 1, same message, `.secret` unchanged. |
| Re-`lock` | Replaced `.secret` files and issued 3 new codes disjoint from the old set. |
| `forget` with valid code | Exit 0, 3 new codes; old password rejected; new password restored byte-identical files. |
| Unsupported variant | `.env.production` never produced a `.secret` and was reported in `inspect` with `likelySecret: true`. |

The temp test project and test virtualenv were removed after verification.

## Security model and limits

- **Password storage:** `env-secret` itself never stores the password. In manual CLI mode the password exists only in the user's password manager or memory. In automatic mode it exists in the user's `ENV_SECRET_PASSWORD` environment variable (shell/system environment or CI secret) — visible to same-user processes, child processes, and CI runners or logs that expose environment variables. In prompt mode (`--prompt`) the password is entered in a local masked dialog and exists only in helper memory for the run; it is not written to disk, command arguments, shell history, or chat. `auto.mjs` never writes the password to disk. Prompt mode requires a desktop GUI session and one of PowerShell/osascript/zenity/kdialog.
- **Recovery codes (CLI):** shown once at `lock`/`forget` time and embedded (encrypted) as three slots in each `.secret`. The CLI writes no recovery file.
- **Recovery codes (automatic/prompt mode):** `auto.mjs` never prints them; `lock` and `recover` write all three in **plaintext** to `.env-secret-recovery.json` at the project root, protected only by filesystem permissions (mode `0600` on POSIX; nominal on Windows) and `.gitignore`. The agent must not read it. The user must back it up to a password manager, restrict access, and never commit, share, or paste it.
- **Unrecoverable loss:** losing both the password (manual/prompt) or `ENV_SECRET_PASSWORD` (automatic) and the recovery codes / recovery file makes decryption impossible.
- **Recovery resets the password:** anyone holding a recovery code or the recovery file and a copy of a `.secret` can reset that password and decrypt it. Rotate the actual secrets if a `.secret` plus recovery codes are exposed.
- **Old copies keep old slots:** recovery codes are not globally one-time. Old Git revisions or copies of `.secret` retain old slots until the source secrets are rotated.
- **Re-keying limits:** `recover` re-encrypts with the current password (`ENV_SECRET_PASSWORD` or the `--prompt` entry) and rotates the recovery file; the old password and old codes stop working for the new `.secret` files, but old copies are unaffected. Changing the encryption password does not revoke secrets already exposed in Git history; rotate the actual credentials.
- **Offline guessing:** an attacker holding a `.secret` can attempt offline password guesses against Argon2id; use a long, unique password.
- **Plaintext handling:** plaintext remains on disk after `lock` until the user removes it. The skill and `auto.mjs` never remove it automatically.
- **Concurrency:** the helpers have no cross-process lock. Run one `auto.mjs` or `git.mjs` invocation at a time per project; concurrent runs could interleave writes or staging.
