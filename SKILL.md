---
name: env-encryption
description: Encrypt, decrypt, and check project environment files with the env-secret npm package (Argon2id + AES-256-GCM). Use when the user asks to encrypt or lock env files, secure environment variables, decrypt or unlock environment configuration, recover or reset an env encryption password, or check env encryption status.
---

# Environment File Encryption (env-secret)

Use the official `env-secret` npm package for every encryption operation. Never substitute dotenvx, senv, encrypted-dotenv, or another tool, and never reimplement its cryptography. Package facts verified against env-secret 1.0.1 are in `REFERENCE.md` beside this file.

## Ground rules

1. **Never read or print env file contents.** Do not `cat`, `Get-Content`, `type`, diff, or attach `.env`, `.env.local`, `.env.*`, or `.secret` files. `inspect.mjs` reports metadata only.
2. **Never run `lock`, `unlock`, or `forget` yourself.** They require a real TTY for a hidden password prompt and fail otherwise; `lock` also prints recovery codes. Hand the exact one-line command to the user and wait.
3. **Never print, capture, echo, or store passwords or recovery codes.** Do not redirect, tee, or log the output of interactive commands.
4. **Never overwrite without consent.** `unlock` overwrites existing plaintext; `lock` replaces existing `.secret` files and rotates recovery codes. Get explicit approval first.
5. **Never delete or rename plaintext env files automatically.** `lock` leaves them in place; that is expected.
6. **Never change Git history, stage, commit, or edit `.gitignore` beyond the package's own commands without approval.** Report suggested Git commands instead.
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

## Step 0: Always run the preflight

From the project root, run the read-only inspector that sits beside this SKILL.md:

```bash
node "<skill-dir>/inspect.mjs"
```

`<skill-dir>` is the absolute path of the folder containing this SKILL.md. The script prints JSON and exits non-zero only if inspection itself failed. It reads metadata, `.gitignore`, Git index/ignore state, the `ENVHIDE` header, and counts `slotNData=` keys. It never outputs env values.

Key fields: `nodeOk`, `packageManager`, `envSecret.{installed,version,declaredInPackageJson}`, `git.isRepo`, `files[]` (each with `plain.{exists,bytes,mtime}`, `encrypted.{exists,format,recoverySlots,bytes,mtime}`, `ignored`, `tracked`, `secretIgnored`, `secretTracked`), `unsupported[]`, `gitignore`, `agentTty`, `checkWouldPass`, `warnings`.

Do not dump raw JSON at the user. Summarize it.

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
7. If any existing file has `encrypted.exists`, stop and warn before proceeding:
   - `lock` will replace that `.secret` file and generate **new** recovery codes; existing recovery codes stop working.
   - Ask for explicit approval (or have the user move the old `.secret` aside first). Do not run `lock` until approved.
8. If any plaintext file is tracked by Git (`tracked` true), report it as a security issue with:
   ```
   git rm --cached .env .env.local
   ```
   Do not run that command without approval. Advise rotating any secrets that were committed.
9. Report unsupported variants (`unsupported[]`); make clear they will not be encrypted. If `likelySecret` is true, flag the risk.
10. Hand off the interactive command. Tell the user to run it in a terminal at the project root:
    ```
    <cli> lock
    ```
    Include: enter the password twice; save the three shown recovery codes in a password manager before closing the terminal; do not paste them here; tell me when it finished. Do not capture, redirect, tee, or log its output.
11. Wait for explicit user confirmation.
12. Verify with a fresh preflight and `<cli> check`:
    - `check` exits 0 and prints `Environment configuration check passed`.
    - For each plaintext that existed before, the matching `.secret` now exists, `format` is `v2`, `recoverySlots` is 3, and size is greater than 0.
    - The plaintext files still exist with unchanged `bytes` and `mtime`.
    - If verification fails, report the actual result and stop. Do not claim success.
13. Report:
    - Created `.secret` paths and sizes.
    - That plaintext files remain by design; ask before removing any (removal is irreversible and should wait until an `unlock` has been proven).
    - Suggested Git commands for the user to run when ready; do not run them:
      ```
      git add .gitignore .env.secret .env.local.secret
      git commit -m "Add encrypted environment configuration"
      ```
      Include `.gitignore` only if it changed. Confirm `secretIgnored` is false for each `.secret` included.
    - Remind them recovery codes exist only in their password manager.

## Workflow: decrypt / unlock

Trigger phrases: "decrypt my environment files", "unlock my environment configuration", "restore env files from secrets".

1. Run Step 0.
2. If no `encrypted.exists`, stop: no `.env.secret` or `.env.local.secret` found; run the lock workflow first.
3. If any present `.secret` has `format` not `v1`/`v2`, warn that it is unreadable or not an env-secret file. `unlock` will fail; suggest restoring a trusted revision from Git or backup. Do not edit the file.
4. Data-loss gate: if a plaintext file exists (`plain.exists`) for any `.secret` that will be restored, stop. `env-secret unlock` overwrites existing `.env`/`.env.local` with no prompt and no backup. Explain which files would be overwritten and require explicit approval, or ask the user to move the existing file(s) aside first. Do not proceed without that approval.
5. Hand off:
   ```
   <cli> unlock
   ```
   Enter the main password once; do not paste it here; tell me when it finished.
6. Wait for confirmation. If the user reports `Invalid password or corrupted secret file.`, nothing was written. Ask them to recheck the password; if lost, go to the recovery workflow.
7. Verify with fresh preflight and `<cli> check`:
   - Matching plaintext now exists for each restored `.secret`.
   - `.secret` files still exist with unchanged `bytes` and `mtime`.
   - `check` still exits 0.
   - Never display decrypted contents. If verification fails, report and stop.
8. Report what was restored, remind that plaintext is gitignored, and do not delete or commit anything.

## Workflow: recover password or rotate recovery codes

Trigger: "I forgot the env password", "reset env encryption password", "recover env files", "rotate recovery codes".

1. Run Step 0. Confirm `.secret` files exist and have `recoverySlots` greater than 0. If 0, recovery is impossible from the files; restore a trusted `.secret` from Git or backup if available, otherwise the data cannot be decrypted. Say so plainly.
2. Hand off:
   ```
   <cli> forget
   ```
   It asks for one recovery code, then a new password twice, and prints three new recovery codes. Old recovery codes are revoked. Tell the user to save the new codes.
   Quirk: the recovery-code prompt is masked and appears only as `*` instead of "Enter recovery code:". Tell the user to type or paste the recovery code at that `*` prompt and press Enter. The new-password prompts display normally.
3. Verify with preflight (`format` v2, `recoverySlots` 3) and `<cli> check`.
4. Note that changing the password does not protect secrets exposed in an older Git revision; those values must be rotated at the source.

## Workflow: status / verify

Trigger phrases: "check the encryption status of my env files", "env encryption status", "are my env files secure", "is my env locked".

1. Run Step 0 preflight and `<cli> status` (non-interactive). Run `<cli> check` to capture its pass/fail. Do not run `lock`, `unlock`, or `forget`.
2. If env-secret is not installed, report that and still report file and Git findings from preflight. Do not install unless asked.
3. Report concisely, never contents:
   - Plaintext environment files detected (from `files[]` and `unsupported[]`).
   - Encrypted files detected, with format and recovery-slot count.
   - Configuration: env-secret installed/version; Node compatible; `.gitignore` exact lines for `.env`/`.env.local`; package manager.
   - Key availability: passwords are never stored by env-secret, so availability cannot be checked; a password is required for every `lock`/`unlock`. Recovery codes embedded in `.secret`: yes/no. Never claim the user knows the password.
   - Readiness: ready to encrypt if plaintext exists, package installed, ignore rules valid, and no blocking error; ready to decrypt if valid `.secret` exists and the plaintext-conflict gate is handled; otherwise state what is missing.
   - Check verdict: pass/fail from `check` exit status.
   - Git risks: tracked plaintext, ignored `.secret` files, not a Git repository.
   - Unsupported `.env.*` variants, flagging those likely to contain secrets.
4. Do not dump raw command output or file contents.

## Error handling

Stop on any failure; report the actual message; never continue as if it worked.

| Message / situation | Meaning | Recovery |
|---|---|---|
| `A TTY is required to enter a password securely.` (exit 2) | `lock`, `unlock`, or `forget` ran without a real terminal. Never retry it from the agent shell. | Hand the command to the user to run in their own terminal. |
| `No .env or .env.local file found.` (exit 1) | Nothing to encrypt. | Create `.env` or `.env.local`, or explain only those are supported. |
| `No .env.secret or .env.local.secret file found.` (exit 1) | Nothing to decrypt. | Run the lock workflow first. |
| `Passwords do not match.` (exit 2) | Typo at the confirm prompt on `lock`/`forget`. Nothing was written. | Re-run the handoff command. |
| `Password must not be empty.` (exit 2) | Empty password submitted. Nothing was written. | Re-run the handoff command and enter a non-empty password. |
| `Encryption verification failed.` (exit 1) | The package's decrypt-and-compare self-check failed. | Do not trust or commit output. Retry; if it repeats, stop and report. |
| `Invalid password or corrupted secret file.` (exit 1) | Wrong password, wrong recovery code, or tampered/corrupt `.secret`. Nothing was written. | Recheck the password. If certain it is right, restore a trusted `.secret` from Git/backup and retry; if the password is lost, use `forget` with a recovery code. Never hand-edit `.secret`. |
| `Unable to safely write output file.` (exit 1) | Atomic write failed (permissions, disk). | Fix disk/permissions and retry. Atomic writes mean no partial output. |
| `Encrypted environment file not found.` (exit 1) | `forget` found no `.secret`. | Run lock first, or restore the `.secret` files. |
| `Environment configuration check failed.` (exit 1) | `check` failed: no `.secret`, an invalid `.secret`, or `.env`/`.env.local` not ignored by exact lines. | Use `inspect.mjs` warnings to identify the condition, fix it, re-check. |
| `Operation failed.` (exit 1) | Unexpected internal error. | Re-run the CLI; report without `--debug`. Never paste env contents into the report. |
| `npm install` fails | Network/registry or Node version issue. | Report the error; confirm Node 20+; do not substitute another package. |
| `.secret` is ignored by Git | A broad `.gitignore` pattern such as `.env*` hides it. | Add `!.env.secret` / `!.env.local.secret` exceptions with approval, or narrow the pattern. |

## Limitations to state when relevant

- Only `.env` and `.env.local` are supported.
- There is no separate key file. The password exists only in the user's password manager or memory; recovery slots are embedded in each `.secret`.
- `lock` does not delete plaintext, and `unlock` overwrites existing plaintext without asking.
- `check` requires exact `.gitignore` lines `.env` and `.env.local`; a `.env*` glob alone fails the check and also hides `.secret` files.
- Recovery codes are not globally one-time: an old Git revision or copy can contain old recovery slots. Rotating requires rotating the exposed secrets at their source.
- An attacker with a `.secret` file can guess passwords offline; use a long, unique password.
- Windows file modes are nominal; `0600` is enforced on POSIX systems.
- `npm install` changes `.gitignore` via postinstall.

Source-level details and verified behavior: see `REFERENCE.md`.

Installing this skill in Claude Code, Codex, Cursor, ChatGPT, or another tool: see `PORTABILITY.md`.
