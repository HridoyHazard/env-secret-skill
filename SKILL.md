---
name: env-encryption
description: Encrypt, decrypt, and check project environment files with the env-secret npm package (Argon2id + AES-256-GCM). Use when the user asks to encrypt or lock env files, secure environment variables, decrypt or unlock environment configuration, recover or reset an env encryption password, check env encryption status, or commit and push a project whose env files are encrypted ("commit and push", "push my changes").
---

# Environment File Encryption (env-secret)

Use the official `env-secret` npm package for every encryption operation. Never substitute dotenvx, senv, encrypted-dotenv, or another tool, and never reimplement its cryptography. Package facts verified against env-secret 1.0.1 are in `REFERENCE.md` beside this file.

## Ground rules

1. **Never read or print env file contents.** Do not `cat`, `Get-Content`, `type`, diff, or attach `.env`, `.env.local`, `.env.*`, or `.secret` files. Never read, print, or attach `.env-secret-recovery.json` either. Only `inspect.mjs`, `auto.mjs`, `git.mjs` (which compares staged text against env values to catch leaks), and the official `env-secret` package internals may read env or secret files, and none of the scripts print their contents.
2. **Never run interactive `env-secret lock`, `unlock`, or `forget` yourself.** They require a real TTY for a hidden password prompt and fail otherwise; `lock` also prints recovery codes. Always use `auto.mjs` instead: it uses `ENV_SECRET_PASSWORD` when set, or with `--prompt` opens a local masked password dialog on the user's desktop. Never ask for the password in chat and never set or pass a secret value yourself. Hand off the interactive CLI only when no local prompt is available and the user has a real terminal.
3. **Never print, capture, echo, or store passwords or recovery codes.** Only `auto.mjs` reads the `ENV_SECRET_PASSWORD` value (the preflight only checks whether it is set) or the password entered in its local dialog, and writes recovery codes to `.env-secret-recovery.json`; report the recovery file path only. Do not redirect, tee, or log the output of interactive commands.
4. **Never overwrite without consent.** `unlock` overwrites existing plaintext; `lock` replaces existing `.secret` files and rotates recovery codes. `auto.mjs` requires `--overwrite` for existing `.secret` files or `.env-secret-recovery.json` (lock), existing plaintext at unlock, and always for `recover`. Get explicit user approval before passing `--overwrite`.
5. **Never delete or rename plaintext env files automatically.** `lock` leaves them in place; that is expected.
6. **Never rewrite Git history or force-push. Stage, commit, and push only through `git.mjs`, and only when the user asks (for example "commit and push").** Never run `git add .`, `git add -A`, `git add -f`, `git push --force`, `git rm --cached`, `git reset --hard`, or any history rewrite yourself, and never work around a `git.mjs` stop with manual Git commands. `env-secret init`, `auto.mjs`, and `git.mjs` may append only the documented `.gitignore` lines (`.env`, `.env.local`, `.env-secret-recovery.json`, exact names of unsupported plaintext variants, and `!.env.secret` / `!.env.local.secret` exceptions). Never stage or commit `.env-secret-recovery.json`.
7. **If a step fails, stop.** Never report success you did not verify.
8. **Never send env contents to any external service, log, or AI tool.**

## Supported files (exact package scope)

| Plaintext | Encrypted | `lock` | `unlock` |
|---|---|---|---|
| `.env` | `.env.secret` | encrypts if `.env` exists | restores `.env` if `.env.secret` exists |
| `.env.local` | `.env.local.secret` | encrypts if `.env.local` exists | restores `.env.local` if `.env.local.secret` exists |

Only these two filenames are supported. `.env.development`, `.env.production`, `.env.test`, `.env.example`, and similar have no mapping in env-secret. Detect them, report them as unsupported, and do not rename or copy them to `.env`. Do not invent another encryption scheme.

## Package manager commands

Map the project's package manager (reported by `inspect.mjs`) to commands:

| Manager | Install | Run CLI |
|---|---|---|
| npm | `npm install --save-dev env-secret` | `npx env-secret <cmd>` |
| pnpm | `pnpm add -D env-secret` | `pnpm exec env-secret <cmd>` |
| yarn | `yarn add -D env-secret` | `yarn env-secret <cmd>` |
| bun | `bun add -d env-secret` | `bunx env-secret <cmd>` |

If the project has no `package.json`, use `npm install --no-save env-secret` and run with `npx env-secret ...`. `npm install` triggers env-secret's postinstall, which appends `.env` and `.env.local` to `.gitignore` if missing. Tell the user this before installing.

## Automated mode (`auto.mjs`)

Use the helper beside this SKILL.md from the project root. When preflight reports `passwordEnvSet: false`, pass `--prompt` so it asks the user for the password in a local masked dialog; when `true`, it reads `ENV_SECRET_PASSWORD` directly.

```bash
node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite] [--prompt]
```

- **Password source:** `ENV_SECRET_PASSWORD` when set (it takes precedence over `--prompt`); otherwise pass `--prompt` to open a local masked password dialog on the user's desktop (Windows PowerShell form, macOS `osascript`, Linux `zenity`/`kdialog`). Tell the user a dialog will open and to enter the password there, never in chat. The helper never accepts a password argument and never prompts in chat. If the variable is missing without `--prompt`, it prints `Error: Missing ENV_SECRET_PASSWORD. Set it in your environment before running.` and exits 2 without touching files. Prompt failures print `Error: Password prompt cancelled or unavailable.` (exit 2) or, when no prompt tool exists, `Error: Password prompt unavailable. Set ENV_SECRET_PASSWORD or run the interactive CLI in a terminal.` (exit 2); an empty entry prints `Error: Password must not be empty.` (exit 2).
- **Project root:** inside a Git work tree the helper walks up from the current directory to the repository root and uses the nearest folder holding `.env`, `.env.local`, or a matching `.secret` file (so it works from a subfolder). Outside a repository, or when nothing is found, it uses the current directory. It prints `Project root: <path>` when that differs from the current directory. It never looks above the repository root and never looks inside `node_modules`.
- **Password confirmation:** with `--prompt`, `lock` and `recover` (which set a new password) open the dialog twice, "Enter" then "Confirm"; a mismatch prints `Error: Passwords do not match.` (exit 2) and writes nothing. `unlock` asks once because a typo only fails safely. With `ENV_SECRET_PASSWORD` set there is no dialog and no confirmation.
- **Restored mtime:** `unlock` gives each restored plaintext file the mtime of its `.secret`, so a later edit shows up as "plaintext newer than encrypted" and `git.mjs` can flag a stale encrypted copy.
- **Crypto:** the helper loads the project-local `env-secret` package (never from the skill folder) and uses its official programmatic API for encryption, decryption, format parsing, and recovery slots. If `env-secret` is not installed in the project it prints `Error: env-secret is not installed in this project. Install it first (for example: npm install --save-dev env-secret).` and exits 1; install it per the package manager table first.
- **Writes:** all `.secret` files and `.env-secret-recovery.json` are written atomically (temp file in the same directory with mode `0600`, fsync, rename; Windows mode bits are nominal). The helper appends only the missing exact `.gitignore` lines `.env`, `.env.local`, and `.env-secret-recovery.json`, preserving all existing content.
- **Recovery file:** `.env-secret-recovery.json` at the project root, JSON `{ "version": 1, "createdAt": "<ISO-8601>", "codes": [3 unique envsecret-... strings] }`. It contains the three recovery codes in plaintext on disk (not encrypted), mode `0600` on POSIX. The helper gitignores it; the user must back it up to a password manager. Never commit, read, print, or ask for it; report its path only. Losing both the password and the recovery file/codes makes decryption impossible.
- **Success output:** `lock` prints `Locked <plaintext> -> <secret> (v2, 3 recovery slots, <bytes> bytes)` per file; `unlock` prints `Restored <file> (<bytes> bytes)`; `recover` prints `Rotated <secret> (v2, 3 recovery slots, <bytes> bytes)` per file; `lock` and `recover` end with `Recovery codes saved to .env-secret-recovery.json (back it up; do not commit; do not read it in chat).` Errors go to stderr as `Error: <message>` with exit 1 (exit 2 for bad usage or a missing password).
- **`recover`:** re-encrypts every `.secret` file with the current password (`ENV_SECRET_PASSWORD` or the `--prompt` entry) as the new password, replaces all `.secret` files, and rotates `.env-secret-recovery.json`. Always requires `--overwrite` plus a valid recovery file. If the recovery file is missing or invalid, restore a backed-up copy to the project root or use the manual `forget` workflow with a backed-up recovery code; never ask the user to paste a code in chat.
- **Never** run `auto.mjs` for `check` or status, and never ask the user to paste the password or the `ENV_SECRET_PASSWORD` value. Pass `--overwrite` only after explicit user approval. Pass `--overwrite` and `--prompt` together when both apply (for example, `recover --overwrite --prompt`).

## Step 0: Always run the preflight

From the project root, run the read-only inspector that sits beside this SKILL.md:

```bash
node "<skill-dir>/inspect.mjs"
```

`<skill-dir>` is the absolute path of the folder containing this SKILL.md. The script prints JSON and exits non-zero only if inspection itself failed. It reads metadata, `.gitignore`, Git index/ignore state, the `ENVHIDE` header, and counts `slotNData=` keys. It also checks whether `ENV_SECRET_PASSWORD` is set (presence only, never the value). It never outputs env values or the password.

Key fields: `nodeOk`, `packageManager`, `passwordEnvSet`, `envSecret.{installed,version,declaredInPackageJson}`, `git.isRepo`, `files[]` (each with `plain.{exists,bytes,mtime}`, `encrypted.{exists,format,recoverySlots,bytes,mtime}`, `ignored`, `tracked`, `secretIgnored`, `secretTracked`), `unsupported[]`, `gitignore`, `agentTty`, `checkWouldPass`, `warnings`.

`passwordEnvSet` is a presence-only boolean: true only when `ENV_SECRET_PASSWORD` is a non-empty string in the agent shell. True means automatic mode is available; it does not prove the password is correct. When false, use prompt mode (`--prompt` local password dialog); fall back to manual mode only if no local prompt is available. Do not dump raw JSON at the user; summarize it.

## On load: start automatically

When the user loads or names the skill without a specific verb ("use the env-encryption skill", "secure my env"), do not ask which workflow. Run Step 0 from the intended project root, then pick from the report:

- Plaintext exists and no `.secret` exists: run the **encrypt / lock** workflow (install `env-secret` first if needed).
- `.secret` exists and no plaintext exists: report that the environment is already encrypted and offer **unlock**. Do not re-lock.
- Both exist: the environment is already encrypted. Do not re-lock. Say so, and say that re-locking after editing `.env` needs `--overwrite` and the user's approval because it rotates recovery codes.
- Neither exists: report that there is nothing to encrypt and that only `.env` and `.env.local` are supported.

Ask the user only where a gate below requires approval.

## Workflow: encrypt / lock

Trigger phrases: "encrypt my environment files", "lock my .env", "secure my environment variables", "encrypt env", "lock env files".

1. Run Step 0 preflight in the intended project root.
2. If `nodeOk` is false, stop: env-secret requires Node.js 20 or newer.
3. If `envSecret.installed` is false:
   - Show and run the install command for the package manager. Mention the postinstall `.gitignore` change.
   - If install fails, report the failure and stop. Do not bypass with another package or a global install.
   - Re-run preflight.
4. If `gitignore.hasEnv` or `gitignore.hasEnvLocal` is false, run `<cli> init`. This only appends the missing exact lines `.env` and/or `.env.local`; it preserves all existing `.gitignore` content.
5. If `gitignore.secretsIgnored` is true, the project's `.gitignore` also hides `.secret` files (for example a `.env*` pattern). Tell the user encrypted files would be ignored and ask whether to add `!.env.secret` and `!.env.local.secret` exceptions (or narrow the pattern). Only edit `.gitignore` with approval.
6. Determine plaintext to encrypt: `files[]` where `plain.exists` is true. If none, stop and say: nothing to encrypt; env-secret only encrypts `.env` and `.env.local`; create one first.
7. If any existing `.secret` file or `.env-secret-recovery.json` exists, stop and warn before proceeding:
   - `lock` will replace those files and generate **new** recovery codes; existing recovery codes and any existing `.env-secret-recovery.json` stop working. `auto.mjs lock` refuses to run without `--overwrite`.
   - Ask for explicit approval (or have the user move the old files aside first). Do not run `lock` or `auto.mjs lock --overwrite` until approved.
8. If any plaintext file is tracked by Git (`tracked` true), report it as a security issue with:
   ```
   git rm --cached .env .env.local
   ```
   Do not run that command without approval. Advise rotating any secrets that were committed.
9. Report unsupported variants (`unsupported[]`); make clear they will not be encrypted. If `likelySecret` is true, flag the risk.
10. Branch on `passwordEnvSet`:
    - **`true` (automatic):** run from the project root:
      ```bash
      node "<skill-dir>/auto.mjs" lock
      ```
      Add `--overwrite` only after explicit approval from step 7. On success the helper prints one `Locked <plaintext> -> <secret> (v2, 3 recovery slots, <bytes> bytes)` line per file and ends with `Recovery codes saved to .env-secret-recovery.json (back it up; do not commit; do not read it in chat).` If it fails, report the actual error and stop. If it says existing files would be replaced, ask for explicit approval from step 7, then re-run with `--overwrite`. Never pass `--overwrite` unilaterally.
    - **`false` (prompt by default):** tell the user a local masked password dialog will open on their desktop twice (enter the password, then confirm it), then run from the project root:
      ```bash
      node "<skill-dir>/auto.mjs" lock --prompt
      ```
      Add `--overwrite` only after explicit approval from step 7. The user enters the password in the dialog, never in chat. Success output is the same as the automatic branch. If the dialog is cancelled or unavailable, report the actual error. Only if no local password dialog is available, hand off the interactive command to run in a real terminal at the project root:
      ```bash
      <cli> lock
      ```
      Include: enter the password twice; save the three shown recovery codes in a password manager before closing the terminal; do not paste them here; tell me when it finished. Do not capture, redirect, tee, or log its output. Wait for explicit user confirmation. Never ask them to paste the password here.
11. Verify with a fresh preflight and `<cli> check` (both modes):
    - `check` exits 0 and prints `Environment configuration check passed`.
    - For each plaintext that existed before, the matching `.secret` now exists, `format` is `v2`, `recoverySlots` is 3, and size is greater than 0.
    - The plaintext files still exist with unchanged `bytes` and `mtime`.
    - Automated mode also: `.env-secret-recovery.json` exists at the project root (check existence and path only; never read its contents) and the helper reported success for every locked file.
    - If verification fails, report the actual result and stop. Do not claim success.
12. Report:
    - Created `.secret` paths and sizes (and in automated mode the helper's `v2`, 3 recovery slots, byte counts).
    - That plaintext files remain by design; ask before removing any (removal is irreversible and should wait until an `unlock` has been proven).
    - Suggested Git commands for the user to run when ready; do not run them:
      ```bash
      git add .gitignore .env.secret .env.local.secret
      git commit -m "Add encrypted environment configuration"
      ```
      Include `.gitignore` only if it changed. Confirm `secretIgnored` is false for each `.secret` included. Never include `.env-secret-recovery.json`.
    - Recovery backup reminder: in manual fallback mode the codes exist only in the user's password manager; in automatic and prompt modes `.env-secret-recovery.json` is the only saved copy of the codes, so back it up to a password manager and never commit, share, or paste it.

## Workflow: decrypt / unlock

Trigger phrases: "decrypt my environment files", "unlock my environment configuration", "restore env files from secrets".

1. Run Step 0.
2. If no `encrypted.exists`, stop: no `.env.secret` or `.env.local.secret` found; run the lock workflow first.
3. If any present `.secret` has `format` not `v1`/`v2`, warn that it is unreadable or not an env-secret file. `unlock` will fail; suggest restoring a trusted revision from Git or backup. Do not edit the file.
4. Data-loss gate: if a plaintext file exists (`plain.exists`) for any `.secret` that will be restored, stop. `env-secret unlock` overwrites existing `.env`/`.env.local` with no prompt and no backup. Explain which files would be overwritten and require explicit approval, or ask the user to move the existing file(s) aside first. Do not proceed without that approval.
5. Branch on `passwordEnvSet`:
   - **`true` (automatic):** run from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" unlock
     ```
     If it reports existing plaintext files would be overwritten, get explicit approval naming those files (step 4), then re-run with `--overwrite`. Never pass `--overwrite` without that approval. On success the helper prints `Restored <file> (<bytes> bytes)` per restored file. If it fails, report the actual error and stop.
   - **`false` (prompt by default):** tell the user a local masked password dialog will open on their desktop, then run from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" unlock --prompt
     ```
     Add `--overwrite` only after explicit approval naming the conflicting files (step 4). If the dialog is cancelled or unavailable, report the actual error. Only if no local password dialog is available, hand off in a real terminal:
     ```bash
     <cli> unlock
     ```
     Enter the main password once; do not paste it here; tell me when it finished. Wait for explicit user confirmation.
6. If either mode reports `Invalid password or corrupted secret file.`, nothing was written (the helper decrypts everything in memory before writing). Ask the user to recheck the password; if lost, go to the recovery workflow.
7. Verify with fresh preflight and `<cli> check`:
   - Matching plaintext now exists for each restored `.secret`.
   - `.secret` files still exist with unchanged `bytes` and `mtime`.
   - `check` still exits 0.
   - Never display decrypted contents. If verification fails, report and stop.
8. Report what was restored, remind that plaintext is gitignored, and do not delete or commit anything.

## Workflow: commit and push

Trigger phrases: "commit and push", "push my changes", "commit everything and push to GitHub", "commit my changes".

The helper is `git.mjs`, beside this SKILL.md. Run it from anywhere inside the repository. It finds the repository root itself.

1. Run the read-only check first:
   ```bash
   node "<skill-dir>/git.mjs" check
   ```
   It reports branch and remote, whether plaintext env files, recovery files, or private keys are staged or tracked, `.gitignore` state, whether each `.secret` is a valid env-secret file, and how many files would be staged. It also scans already-staged content and unpushed commits read-only for the same secret patterns, and it does not fail on plaintext env files that `commit-push` would auto-ignore first. It changes nothing. If it exits non-zero, stop, explain the printed reason, and fix only what the user approves.
2. If it says a plaintext env file has no matching `.secret`, or that the `.secret` may be out of date (the plaintext is newer), stop and run the **encrypt / lock** workflow first (re-locking needs `--overwrite` approval). Use `--allow-stale` only after the user confirms the env values did not change.
3. Write a one-line imperative commit message from the change list (`git status --short` and `git diff --stat`; never run a content diff on env files). Never include secret values.
4. Run:
   ```bash
   node "<skill-dir>/git.mjs" commit-push --message "<message>"
   ```
   Add `--no-push` to commit only, or `--remote <name>` to push elsewhere. Without `--message` it writes a generic one. The helper:
   - appends missing `.gitignore` lines (`.env`, `.env.local`, `.env-secret-recovery.json`, unsupported plaintext variants like `.env.production`) and adds `!.env.secret` / `!.env.local.secret` if a broad pattern such as `.env*` hides the encrypted files;
   - stops if any plaintext env file, recovery file, or private key file is already staged, tracked, or sitting in an unpushed commit;
   - checks each `.secret` is valid, and stops if a plaintext file has no `.secret`;
   - stages explicit paths only (never `git add .`), then scans the staged diff for private keys, cloud tokens, recovery codes, the current `ENV_SECRET_PASSWORD` value, and any value copied from a local env file. Findings name the file and rule, never the value. On a finding it unstages only the paths it staged in that run (your own staging is left alone) and stops. It also scans the commit message the same way before committing, unstaging its paths on a finding;
   - commits, re-checks everything about to be pushed (including earlier local commits; skipped with `--no-push`), then runs a plain `git push` (adds `-u` the first time) and confirms the remote-tracking branch matches `HEAD`.
5. Report the commit hash, branch, remote, and number of files. If it stopped, give the exact reason and the fix. Never retry with a force flag, never bypass a stop with `git add -f` or manual commits, and never run `git rm --cached` or history rewrites without explicit approval.
6. A rejected push (`The remote has commits you do not have`) means someone else pushed. Tell the user to pull or rebase; never force-push.

## Workflow: recover password or rotate recovery codes

Trigger: "I forgot the env password", "reset env encryption password", "recover env files", "rotate recovery codes".

1. Run Step 0. Confirm `.secret` files exist and have `recoverySlots` greater than 0. If 0, recovery is impossible from the files; restore a trusted `.secret` from Git or backup if available, otherwise the data cannot be decrypted. Say so plainly.
2. Branch on `passwordEnvSet`:
   - **`true` (automatic):** explain that `recover` re-encrypts every `.secret` file with the current `ENV_SECRET_PASSWORD` value as the new password, replaces all `.secret` files, and rotates `.env-secret-recovery.json` (the old password and old recovery codes stop working). Get explicit approval, then run from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" recover --overwrite
     ```
     `recover` always requires `--overwrite`. On success the helper prints `Rotated <secret> (v2, 3 recovery slots, <bytes> bytes)` per file and ends with `Recovery codes saved to .env-secret-recovery.json (back it up; do not commit; do not read it in chat).` If it fails, report the actual error and stop.
     If the helper reports `Recovery file .env-secret-recovery.json is missing or invalid. Restore a backed-up copy or use the manual env-secret forget workflow.`, either have the user restore a backed-up copy to `.env-secret-recovery.json` in the project root (if they have one) and re-run, or fall back to the manual `forget` handoff using a backed-up recovery code. Never ask for the recovery code in chat.
   - **`false` (prompt by default):** same explanation, but tell the user the helper reads the recovery code from `.env-secret-recovery.json` internally and opens a local masked dialog asking for the new password. Get explicit approval, then run from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" recover --overwrite --prompt
     ```
     The password entered in the dialog becomes the new password. On success output is the same as the automatic branch. If the dialog is cancelled/unavailable or the recovery file is missing or invalid, report the actual error. Only if the user has a backed-up recovery code and no local password dialog, hand off in a real terminal:
     ```bash
     <cli> forget
     ```
     It asks for one recovery code, then a new password twice, and prints three new recovery codes. Old recovery codes are revoked. Tell the user to save the new codes.
     Quirk: the recovery-code prompt is masked and appears only as `*` instead of "Enter recovery code:". Tell the user to type or paste the recovery code at that `*` prompt and press Enter. The new-password prompts display normally.
3. Verify with preflight (`format` v2, `recoverySlots` 3) and `<cli> check`. In automated mode, also remind the user that backing up the rotated `.env-secret-recovery.json` is their responsibility (do not read it).
4. Note that the old password and old recovery codes no longer work, and that changing the password does not protect secrets exposed in an older Git revision; those values must be rotated at the source.

## Workflow: status / verify

Trigger phrases: "check the encryption status of my env files", "env encryption status", "are my env files secure", "is my env locked".

1. Run Step 0 preflight and `<cli> status` (non-interactive). Run `<cli> check` to capture its pass/fail. Do not run `lock`, `unlock`, `forget`, or `auto.mjs`.
2. If env-secret is not installed, report that and still report file and Git findings from preflight. Do not install unless asked.
3. Report concisely, never contents:
   - Plaintext environment files detected (from `files[]` and `unsupported[]`).
   - Encrypted files detected, with format and recovery-slot count.
   - Configuration: env-secret installed/version; Node compatible; `.gitignore` exact lines for `.env`/`.env.local`; package manager.
   - Key availability: passwords are never stored by env-secret, so password correctness cannot be checked; a password is required for every `lock`/`unlock`. Report `passwordEnvSet` as "automatic mode available" when true and "automatic mode not available" when false; never claim it means the password is correct. Recovery codes embedded in `.secret`: yes/no. Never claim the user knows the password.
   - Readiness: ready to encrypt if plaintext exists, package installed, ignore rules valid, and no blocking error; ready to decrypt if valid `.secret` exists and the plaintext-conflict gate is handled; otherwise state what is missing.
   - Check verdict: pass/fail from `check` exit status.
   - Git risks: tracked plaintext, ignored `.secret` files, not a Git repository.
   - Unsupported `.env.*` variants, flagging those likely to contain secrets.
4. Do not dump raw command output or file contents.

## Error handling

Stop on any failure; report the actual message; never continue as if it worked.

| Message / situation | Meaning | Recovery |
|---|---|---|
| `A TTY is required to enter a password securely.` (exit 2) | `lock`, `unlock`, or `forget` ran without a real terminal. Never retry it from the agent shell. | Use `auto.mjs` with `--prompt` for a local password dialog, or hand the command to the user to run in their own terminal. |
| `No .env or .env.local file found.` (exit 1) | Nothing to encrypt. | Create `.env` or `.env.local`, or explain only those are supported. |
| `No .env.secret or .env.local.secret file found.` (exit 1) | Nothing to decrypt. | Run the lock workflow first. |
| `Passwords do not match.` (exit 2) | Typo at the confirm prompt on `lock`/`forget`. Nothing was written. | Re-run the handoff command. |
| `Password must not be empty.` (exit 2) | Empty password submitted via the `auto.mjs --prompt` dialog or the CLI confirm prompt. Nothing was written. | Retry and enter a non-empty password. |
| `Encryption verification failed.` (exit 1) | The package's decrypt-and-compare self-check failed. | Do not trust or commit output. Retry; if it repeats, stop and report. |
| `Invalid password or corrupted secret file.` (exit 1) | Wrong password, wrong recovery code, or tampered/corrupt `.secret`. Nothing was written (the helper decrypts everything in memory first). | Recheck the password. If certain it is right, restore a trusted `.secret` from Git/backup and retry; if the password is lost, use the recovery workflow. Never hand-edit `.secret`. |
| `Unable to safely write output file.` (exit 1) | Atomic write failed (permissions, disk). | Fix disk/permissions and retry. Atomic writes mean no partial output. |
| `Encrypted environment file not found.` (exit 1) | `forget` found no `.secret`. | Run lock first, or restore the `.secret` files. |
| `Missing ENV_SECRET_PASSWORD. Set it in your environment before running.` (exit 2) | `auto.mjs` ran without `--prompt` and found `ENV_SECRET_PASSWORD` unset or empty. Nothing was written. | Re-run with `--prompt` for the local password dialog; or the user sets `ENV_SECRET_PASSWORD` in their own environment or CI secret and starts a new agent session so the shell inherits it; never ask for the value. Or use the manual handoff. |
| `Password prompt cancelled or unavailable.` (exit 2) | The `auto.mjs --prompt` local password dialog was cancelled or could not run (no display, prompt tool error). Nothing was written. | Retry; if no local desktop prompt is available, set `ENV_SECRET_PASSWORD` and start a new agent session, or hand off the manual command in a real terminal. |
| `Password prompt unavailable. Set ENV_SECRET_PASSWORD or run the interactive CLI in a terminal.` (exit 2) | No supported password prompt tool was found. Nothing was written. | Set `ENV_SECRET_PASSWORD` and start a new agent session, or hand off the manual command in a real terminal. |
| `Usage: node auto.mjs <lock\|unlock\|recover> [--overwrite] [--prompt]` (exit 2) | Bad command or flags. Nothing was written. | Run one of `lock`, `unlock`, `recover`, optionally with `--overwrite` and/or `--prompt`. |
| `env-secret is not installed in this project. Install it first (for example: npm install --save-dev env-secret).` (exit 1) | `auto.mjs` could not resolve the project-local package. | Install it with the package manager table, then retry. |
| `Existing ... would be replaced. Re-run with --overwrite only after explicit approval.` (exit 1) | `auto.mjs lock` found existing `.secret` file(s) or `.env-secret-recovery.json`. Nothing was written. | Ask for explicit approval (replacement rotates recovery codes), then re-run with `--overwrite`; otherwise use the manual handoff. Never pass the flag unilaterally. |
| `Existing ... would be overwritten. Re-run with --overwrite only after explicit approval.` (exit 1) | `auto.mjs unlock` found existing plaintext file(s) at a restore target. Nothing was written. | Ask for explicit approval naming the files, then re-run with `--overwrite`; otherwise use the manual handoff. |
| `recover replaces encrypted files and recovery codes. Re-run with --overwrite only after explicit approval.` (exit 1) | `auto.mjs recover` was run without `--overwrite`. Nothing was written. | Get explicit approval and run `recover --overwrite`. |
| `Recovery file .env-secret-recovery.json is missing or invalid. Restore a backed-up copy or use the manual env-secret forget workflow.` (exit 1) | `auto.mjs recover` could not read a valid recovery file. Nothing was written. | Restore a backed-up copy to the project root and retry, or use the manual `forget` handoff with a backed-up recovery code. Never ask for the code in chat. |
| `Node.js 20 or newer is required.` (exit 1) | `auto.mjs` ran on an older Node.js. | Upgrade Node.js to 20 or newer. |
| `Verification failed for <file>.` (exit 1) | `auto.mjs` could not re-read and verify output it wrote. | Report the failure and stop; do not claim success. Re-run preflight to inspect state before retrying. |
| `Environment configuration check failed.` (exit 1) | `check` failed: no `.secret`, an invalid `.secret`, or `.env`/`.env.local` not ignored by exact lines. | Use `inspect.mjs` warnings to identify the condition, fix it, re-check. |
| `Operation failed.` (exit 1) | Unexpected internal error. | Re-run the CLI; report without `--debug`. Never paste env contents into the report. |
| `npm install` fails | Network/registry or Node version issue. | Report the error; confirm Node 20+; do not substitute another package. |
| `.secret` is ignored by Git | A broad `.gitignore` pattern such as `.env*` hides it. | `git.mjs commit-push` adds `!.env.secret` / `!.env.local.secret` exceptions itself; otherwise add them or narrow the pattern. |
| `Error: Passwords do not match.` (exit 2) | `auto.mjs --prompt` confirmation differed from the first entry. Nothing was written. | Re-run and type the same password twice. |
| `Error: Sensitive files are already staged / tracked ...` (`git.mjs`, exit 1) | A plaintext env file, recovery file, or private key is in the index or in `HEAD`. Nothing was committed. | Report the paths. With approval the user runs `git restore --staged -- <path>` (staged) or `git rm --cached -- <path>` (tracked), then rotates any secret that was committed. |
| `Error: Secret-looking content in the staged diff` (`git.mjs`, exit 1) | The staged diff contains a key, token, recovery code, the env password, or a value from a local env file. Content the user had staged is reported before anything changes (fix or unstage it yourself); otherwise the paths this run staged were unstaged and nothing was committed. | Remove the secret from the file, or move it to `.env`, then retry. |
| `Error: Commit message looks like it contains a secret.` (`git.mjs`, exit 1) | The `--message` text matched a secret pattern or a value from a local env file. The paths this run staged were unstaged; nothing was committed. | Rewrite the message without the secret, then retry. |
| `Error: .env was modified after .env.secret ...` (`git.mjs`, exit 1) | The plaintext is newer than its encrypted copy, so the committed `.secret` may be stale. | Re-lock with `--overwrite` after approval, or pass `--allow-stale` if the values did not change. |
| `Error: Unpushed commits contain sensitive files` (`git.mjs`, exit 1) | An earlier local commit includes plaintext env files. Nothing was pushed. | The user must fix history themselves; never rewrite it for them without explicit approval. |
| `Error: git push failed` ... `nothing was force-pushed` (`git.mjs`, exit 1) | The remote has newer commits. | Pull or rebase, then run commit and push again. |

## Limitations to state when relevant

- Only `.env` and `.env.local` are supported. Other plaintext variants (`.env.production`, `.env.development`, `.env.test`) are reported and ignored by Git, never encrypted and never pushed, so they must be shared another way.
- The helpers have no cross-process lock. Run one `auto.mjs` or `git.mjs` invocation at a time per project; concurrent runs could interleave writes or staging.
- `git.mjs` is a guard, not a guarantee. Its content scan uses fixed patterns plus the values in local env files, so it can miss unusual secrets and can flag a harmless long value copied from `.env`. Stale-copy detection relies on file modification times and is skipped by `--allow-stale`.
- `git.mjs` never creates remotes, never pulls or rebases, and never rewrites history.
- There is no separate key file. `env-secret` stores neither the password nor recovery codes; the password exists in the user's password manager, memory, `ENV_SECRET_PASSWORD` (for automatic mode), or only transiently in `auto.mjs` memory after the local `--prompt` dialog. `auto.mjs` never writes the password to disk. Recovery slots are embedded in each `.secret`, and automatic/prompt mode also saves the plaintext recovery codes in `.env-secret-recovery.json`.
- `ENV_SECRET_PASSWORD` is visible to same-user processes, child processes, and CI runners/logs that expose environment variables. It is not stored by env-secret or `auto.mjs`; the user sets and rotates it outside chat. With `--prompt`, the password is typed into a local masked dialog and never enters chat, command arguments, or shell history; it stays in helper memory for the run. The local dialog needs a desktop GUI session (Windows PowerShell; macOS `osascript`; Linux `zenity` or `kdialog`).
- `.env-secret-recovery.json` contains all three recovery codes in plaintext on disk (not encrypted). Only filesystem permissions (mode `0600` on POSIX; mode bits are nominal on Windows) and `.gitignore` protect it. Back it up to a password manager; never commit, share, or paste it, and never read it in chat.
- Losing both the env password and the recovery file/codes makes decryption impossible. `recover` re-encrypts with the current password (`ENV_SECRET_PASSWORD` or the `--prompt` entry) as the new password.
- `lock` does not delete plaintext, and `unlock` overwrites existing plaintext without asking (the helper requires `--overwrite` first).
- `check` requires exact `.gitignore` lines `.env` and `.env.local`; a `.env*` glob alone fails the check and also hides `.secret` files.
- Recovery codes are not globally one-time: an old Git revision or copy can contain old recovery slots. Rotating requires rotating the exposed secrets at their source.
- An attacker with a `.secret` file can guess passwords offline; use a long, unique password.
- Windows file modes are nominal; `0600` is enforced on POSIX systems.
- `npm install` changes `.gitignore` via postinstall.

Source-level details and verified behavior: see `REFERENCE.md`.

Installing this skill in Claude Code, Codex, Cursor, ChatGPT, or another tool: see `PORTABILITY.md`.
