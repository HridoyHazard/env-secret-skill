# env-encryption

An agent skill for encrypting, decrypting, and checking project environment files with the official [`env-secret`](https://www.npmjs.com/package/env-secret) npm package (Argon2id + AES-256-GCM).

> This repository contains the **AI-agent skill**, not the encryption package itself. When you use the skill in a project, it installs and drives `env-secret` in that project. The skill never reimplements encryption and never substitutes another tool.

Works with any Agent Skills-compatible harness or model: Claude Code, OpenCode, Codex CLI, Cursor, GitHub Copilot, Gemini/Antigravity CLI, ChatGPT desktop, and chat-only assistants in manual mode. Model family does not matter; what matters is whether the tool can discover `SKILL.md` and run local shell commands.

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Installation](#installation)
  - [Which agents are supported](#which-agents-are-supported)
  - [Install for one tool](#install-for-one-tool)
  - [Install for all tools](#install-for-all-tools)
  - [Project-level install](#project-level-install)
  - [Verify the install](#verify-the-install)
- [Quick start: lock your env files](#quick-start-lock-your-env-files)
- [Detailed usage](#detailed-usage)
  - [Encrypt / lock](#encrypt--lock)
  - [Decrypt / unlock](#decrypt--unlock)
  - [Check status](#check-status)
  - [Recover a forgotten password](#recover-a-forgotten-password)
- [Using it manually without skill discovery](#using-it-manually-without-skill-discovery)
- [How the skill protects you](#how-the-skill-protects-you)
- [Supported files and package behavior](#supported-files-and-package-behavior)
- [Git workflow](#git-workflow)
- [Troubleshooting](#troubleshooting)
- [Limitations and security model](#limitations-and-security-model)
- [Repository layout](#repository-layout)
- [Testing](#testing)

## What it does

You ask your AI agent to lock, unlock, or check your env files. The skill tells the agent how to:

1. Inspect the project read-only without ever reading env values or secret files.
2. Install `env-secret` with the project's own package manager if needed.
3. Prepare `.gitignore` and flag risks such as tracked plaintext, ignored `.secret` files, existing `.secret` files, and unsupported `.env.*` variants.
4. Hand you the exact interactive command to run in your own terminal, because `lock`, `unlock`, and `forget` require a real TTY for password prompts and (for `lock`) print recovery codes.
5. Verify the result with `node inspect.mjs` and `env-secret check`.
6. Report exactly what happened and the Git commands you may want to run next.

Supported file mappings (the complete scope of `env-secret`):

| Plaintext | Encrypted |
|---|---|
| `.env` | `.env.secret` |
| `.env.local` | `.env.local.secret` |

`.env.development`, `.env.production`, `.env.test`, `.env.example`, and other variants are reported as unsupported and are never renamed, copied, or encrypted.

## Requirements

- **Node.js 20 or newer** for `inspect.mjs` and the `env-secret` CLI.
- **Git** (recommended) for ignore/tracking checks and committing encrypted files.
- **A real interactive terminal** for `lock`, `unlock`, and `forget`. These commands fail in agent shells or other non-TTY environments.
- **An Agent Skills-compatible agent with shell/file access** for the full workflow, or any chat model for manual guidance.

No global installation of `env-secret` is needed. The skill installs it into each project that uses it.

## Installation

The repository root is the skill directory: `SKILL.md` sits beside `inspect.mjs`, `REFERENCE.md`, and `PORTABILITY.md`. Clone the whole repository into a folder named `env-encryption` so the directory name matches the skill name.

### Which agents are supported

| Agent / surface | Global skill directory | Project skill directory | Local execution |
|---|---|---|---|
| **Claude Code** | `~/.claude/skills/` | `.claude/skills/` | Yes |
| **OpenCode** | `~/.config/opencode/skills/` | `.opencode/skills/` | Yes |
| **Codex CLI** | `~/.codex/skills/` | `.agents/skills/` | Yes |
| **Cursor** | `~/.agents/skills/` or `~/.cursor/skills/` | `.agents/skills/` or `.cursor/skills/` | Yes |
| **GitHub Copilot** (VS Code / coding agent) | `~/.copilot/skills/` | `.github/skills/` (also `.claude/skills/`, `.agents/skills/`) | Yes |
| **Gemini CLI / Antigravity CLI** and other Agent Skills tools | `~/.agents/skills/` (Gemini also recognizes `.gemini/skills/`) | `.agents/skills/` (Gemini also recognizes `.gemini/skills/`) | Yes |
| **ChatGPT desktop** | Add the folder through the app's Skills/Plugins surface | Workspace skills if available in your app version | Depends on local shell/folder access |
| **ChatGPT web, Claude web/mobile, any chat-only model** | Not applicable | Not applicable | No — use [manual mode](#using-it-manually-without-skill-discovery) |

`~` means your home directory; on Windows that is `C:\Users\<you>`.

Notes:

- **Codex** skips hidden entries and symlinks when scanning skill directories, so use a real clone or copy rather than a symlink.
- Product skill-directory support changes over time. If a tool does not auto-discover the skill, install it at project level or add a pointer in `AGENTS.md` / `CLAUDE.md` (see [PORTABILITY.md](PORTABILITY.md)).
- **Chat-only surfaces cannot read your disk or run commands.** No skill can change that. They can still guide you step by step while you run the terminal commands yourself.

### Install for one tool

Clone the repository into that tool's skill folder. Examples:

**Claude Code (PowerShell):**

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.claude\skills" | Out-Null
git clone https://github.com/HridoyHazard/env-secret-skill.git "$env:USERPROFILE\.claude\skills\env-encryption"
```

**Claude Code (macOS / Linux):**

```bash
mkdir -p "$HOME/.claude/skills"
git clone https://github.com/HridoyHazard/env-secret-skill.git "$HOME/.claude/skills/env-encryption"
```

**OpenCode (PowerShell):**

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.config\opencode\skills" | Out-Null
git clone https://github.com/HridoyHazard/env-secret-skill.git "$env:USERPROFILE\.config\opencode\skills\env-encryption"
```

**OpenCode (macOS / Linux):**

```bash
mkdir -p "$HOME/.config/opencode/skills"
git clone https://github.com/HridoyHazard/env-secret-skill.git "$HOME/.config/opencode/skills/env-encryption"
```

**Codex CLI (PowerShell):**

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.codex\skills" | Out-Null
git clone https://github.com/HridoyHazard/env-secret-skill.git "$env:USERPROFILE\.codex\skills\env-encryption"
```

**Codex CLI (macOS / Linux):**

```bash
mkdir -p "$HOME/.codex/skills"
git clone https://github.com/HridoyHazard/env-secret-skill.git "$HOME/.codex/skills/env-encryption"
```

**Cursor, Gemini/Antigravity CLI, and other shared `.agents` tools (PowerShell):**

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.agents\skills" | Out-Null
git clone https://github.com/HridoyHazard/env-secret-skill.git "$env:USERPROFILE\.agents\skills\env-encryption"
```

**Cursor / `.agents` tools (macOS / Linux):**

```bash
mkdir -p "$HOME/.agents/skills"
git clone https://github.com/HridoyHazard/env-secret-skill.git "$HOME/.agents/skills/env-encryption"
```

**GitHub Copilot (PowerShell):**

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.copilot\skills" | Out-Null
git clone https://github.com/HridoyHazard/env-secret-skill.git "$env:USERPROFILE\.copilot\skills\env-encryption"
```

To update a clone later:

```bash
git -C "<skill-dir>" pull --ff-only
```

### Install for all tools

PowerShell (Windows):

```powershell
$repo = "https://github.com/HridoyHazard/env-secret-skill.git"
$roots = @(
  "$env:USERPROFILE\.config\opencode\skills",
  "$env:USERPROFILE\.claude\skills",
  "$env:USERPROFILE\.codex\skills",
  "$env:USERPROFILE\.agents\skills",
  "$env:USERPROFILE\.copilot\skills"
)
foreach ($root in $roots) {
  $dest = Join-Path $root "env-encryption"
  New-Item -ItemType Directory -Force -Path $root | Out-Null
  if (Test-Path (Join-Path $dest ".git")) {
    git -C $dest pull --ff-only
  } elseif (Test-Path $dest) {
    Write-Warning "Skipped $dest (exists and is not a git clone)"
  } else {
    git clone $repo $dest
  }
}
```

macOS / Linux:

```bash
repo="https://github.com/HridoyHazard/env-secret-skill.git"
for root in \
  "$HOME/.config/opencode/skills" \
  "$HOME/.claude/skills" \
  "$HOME/.codex/skills" \
  "$HOME/.agents/skills" \
  "$HOME/.copilot/skills"; do
  dest="$root/env-encryption"
  mkdir -p "$root"
  if [ -d "$dest/.git" ]; then
    git -C "$dest" pull --ff-only
  elif [ -e "$dest" ]; then
    echo "Skipped $dest (exists and is not a git clone)"
  else
    git clone "$repo" "$dest"
  fi
done
```

### Project-level install

To make the skill available only to one project, clone into that project's skill folder and commit it if you want teammates to get it:

| Tool | Project path |
|---|---|
| Claude Code | `.claude/skills/env-encryption/` |
| OpenCode | `.opencode/skills/env-encryption/` |
| Codex CLI | `.agents/skills/env-encryption/` |
| Cursor | `.agents/skills/env-encryption/` or `.cursor/skills/env-encryption/` |
| GitHub Copilot | `.github/skills/env-encryption/` |
| Gemini / Antigravity CLI | `.agents/skills/env-encryption/` |

Example from your project root:

```powershell
git clone https://github.com/HridoyHazard/env-secret-skill.git ".claude\skills\env-encryption"
```

For tools that do not auto-discover skills, add this pointer to `AGENTS.md`, `CLAUDE.md`, or your Cursor rules file:

```markdown
## Environment files
For encrypting, decrypting, or checking env files, follow
`.agents/skills/env-encryption/SKILL.md`.
Never read, print, or commit plaintext `.env` files.
```

For **ChatGPT desktop**, add the `env-encryption` folder through the app's Skills/Plugins surface (menu names vary by version). If your version supports workspace skills, point it at the folder in your workspace.

### Verify the install

Check Node, then run the inspector's self-test from the installed folder:

```bash
node --version
node "<skill-dir>/selftest.mjs"
```

`node --version` should be `v20` or newer. The self-test should print:

```text
PASS inspect: no plaintext leak, metadata, variants, gitignore, readiness
```

Then open your agent in a project that has `.env` or `.env.local`, and ask a trigger question such as `Check the encryption status of my env files`. The skill's `description` frontmatter is what causes the agent to select it automatically.

## Quick start: lock your env files

1. Open a terminal in your **project root** (the folder containing `.env`).
2. Start your agent (Claude Code, OpenCode, Codex, Cursor, etc.) in that folder.
3. Ask:
   ```text
   Lock my .env file
   ```
   or, to force the skill explicitly:
   ```text
   Use the env-encryption skill to encrypt my environment files.
   ```
4. The agent runs the read-only preflight. It may install `env-secret` into the project as a dev dependency and ensure `.gitignore` has the exact `.env` and `.env.local` lines. It then stops and gives you a one-line command to run yourself, usually:
   ```bash
   npx env-secret lock
   ```
5. In **your own terminal** at the project root, run that command:
   - Enter your password twice.
   - Copy the **three recovery codes** it prints into your password manager immediately. They are shown once.
   - Do not paste the password or recovery codes into the chat.
   - Close the terminal.
6. Reply to the agent:
   ```text
   Done
   ```
7. The agent verifies with a fresh preflight and `env-secret check`, then reports the created `.secret` files. It will not print file contents.
8. When ready, commit the encrypted files (not plaintext):
   ```bash
   git add .gitignore .env.secret .env.local.secret
   git commit -m "Add encrypted environment configuration"
   ```

Example conversation:

> **You:** Encrypt my environment files.
>
> **Agent:** Found `.env` and `.env.local`. `env-secret` is installed and `.gitignore` has the required lines. Run this in your own terminal at the project root:
> ```bash
> npx env-secret lock
> ```
> Enter your password twice and save the 3 recovery codes in your password manager. Don't paste them here. Tell me when it finishes.
>
> **You:** Done.
>
> **Agent:** Verified with `env-secret check`. Created `.env.secret` and `.env.local.secret` (ENVHIDE v2, 3 recovery slots each). Plaintext files remain untouched. To commit:
> ```bash
> git add .gitignore .env.secret .env.local.secret
> git commit -m "Add encrypted environment configuration"
> ```

If your project uses pnpm, Yarn, or Bun, the agent hands you the matching command instead:

| Package manager | Install `env-secret` | Run the CLI |
|---|---|---|
| npm | `npm install --save-dev env-secret` | `npx env-secret <command>` |
| pnpm | `pnpm add -D env-secret` | `pnpm exec env-secret <command>` |
| Yarn | `yarn add -D env-secret` | `yarn env-secret <command>` |
| Bun | `bun add -d env-secret` | `bunx env-secret <command>` |

If the project has no `package.json`, the fallback is `npm install --no-save env-secret` and `npx env-secret <command>`.

> **Note:** `npm install env-secret` runs a postinstall step that appends `.env` and `.env.local` to `.gitignore` if missing. The skill tells you before installing.

## Detailed usage

You never need to memorize CLI flags. Describe the outcome you want in plain language; the skill selects the workflow. You can also name the skill explicitly: `Use the env-encryption skill to ...`.

| What you want | What to say |
|---|---|
| Encrypt or lock env files | `Encrypt my environment files` · `Lock my .env file` · `Secure my environment variables` · `Lock env files` |
| Decrypt or unlock env files | `Decrypt my environment files` · `Unlock my environment configuration` · `Restore env files from secrets` |
| Check status without changing anything | `Check the encryption status of my env files` · `Are my env files secure?` · `Is my env locked?` |
| Recover a lost password or rotate codes | `I forgot the env password` · `Reset env encryption password` · `Recover env files` · `Rotate recovery codes` |

### Encrypt / lock

What the agent does:

1. Runs `inspect.mjs` from the project root. It reports Node compatibility, package manager, whether `env-secret` is installed, plaintext and encrypted files, `.gitignore` exact lines, Git tracking/ignore state, unsupported `.env.*` variants, and `check` readiness. It never reads or prints env values.
2. Stops if Node is older than 20.
3. Installs `env-secret` as a dev dependency if needed (or tells you it failed; it never substitutes another package or installs globally).
4. Runs `env-secret init` if `.env` or `.env.local` is missing from `.gitignore` as an exact line. Existing `.gitignore` content is preserved.
5. Warns if `.gitignore` also hides `.secret` files (for example a `.env*` pattern) and asks before adding `!.env.secret` / `!.env.local.secret` exceptions.
6. Stops if there is no `.env` or `.env.local`, or if any existing `.secret` would be replaced. Re-locking replaces the `.secret` files and issues **new** recovery codes; old codes stop working. It asks for explicit approval before this.
7. Flags any plaintext env file already tracked by Git and suggests `git rm --cached .env .env.local` — but does not run it or rewrite Git history without approval.
8. Lists unsupported variants such as `.env.production` and clarifies they will not be encrypted.
9. Hands you the interactive command and waits. It never runs `lock` itself, never captures output, and never asks you to paste your password or codes.
10. After you confirm, verifies:
    - `env-secret check` exits 0 with `Environment configuration check passed`.
    - Each expected `.secret` exists, is format `v2`, has 3 recovery slots, and is non-empty.
    - Each original plaintext has the same byte size and modification time as before.
11. Reports created `.secret` paths and sizes, reminds you plaintext remains by design, and gives you Git commands to run yourself.

What you do:

1. Run the one-line command in a real terminal at the project root.
2. Enter your password twice. Use a long, unique password stored in a password manager.
3. Immediately save the three printed recovery codes. Each looks like `envsecret-<random>`. They are shown once and are not stored anywhere else.
4. Close the terminal and tell the agent you're done.

Result:

```text
.env          -> .env.secret
.env.local    -> .env.local.secret
```

The plaintext files are **not deleted**. That is intentional: the skill never deletes plaintext automatically. Keep them until you have proven `unlock` works and have a password/recovery-code backup; only then remove them yourself if you choose.

### Decrypt / unlock

What the agent does:

1. Runs the preflight and checks that at least one `.secret` file exists and has a valid `ENVHIDE` format (`v1` or `v2`).
2. Applies a **data-loss gate**: if `.env` or `.env.local` already exists for a `.secret` that would be restored, the agent stops. `env-secret unlock` overwrites existing plaintext with no prompt and no backup. You must explicitly approve the overwrite or move the existing file aside first.
3. Hands you the command:
   ```bash
   npx env-secret unlock
   ```
   (or the equivalent for your package manager).
4. Waits for your confirmation, then verifies that each restored plaintext exists and each `.secret` is unchanged (bytes and modification time), and that `env-secret check` still passes. It never displays decrypted contents.

What you do:

1. Run the command in your own terminal at the project root.
2. Enter your main password once. Typing is masked; the password is never stored.
3. If you see `Invalid password or corrupted secret file.`, nothing was written. Recheck the password; if it is lost, use the recovery workflow.
4. Tell the agent when it finishes.

### Check status

Ask:

```text
Check the encryption status of my env files
```

This workflow is read-only. The agent runs `inspect.mjs`, `env-secret status`, and `env-secret check`. It does not install anything unless you ask, and it never runs `lock`, `unlock`, or `forget`.

The report covers:

- Plaintext env files detected, including unsupported `.env.*` variants (flagged if they likely contain secrets).
- Encrypted files detected, with format (`v1`/`v2`) and recovery-slot count.
- Whether `env-secret` is installed and its real version; Node compatibility; `.gitignore` exact lines; package manager.
- Password availability: env-secret stores no passwords, so the agent cannot verify you know the password. It only checks whether recovery slots are embedded in the `.secret`.
- Readiness to encrypt or decrypt, and what is missing if not ready.
- `env-secret check` pass/fail verdict.
- Git risks: plaintext tracked, `.secret` ignored, or not a Git repository.

### Recover a forgotten password

Use this when you lost the main password but still have at least one recovery code and a `.secret` file with recovery slots.

Ask:

```text
I forgot the env password
```

What the agent does:

1. Confirms `.secret` files exist and have recovery slots. If there are no slots, it says recovery is impossible from those files; only a trusted backup or Git revision with a recoverable `.secret` could help, otherwise the data cannot be decrypted.
2. Hands you:
   ```bash
   npx env-secret forget
   ```
3. Verifies the new `.secret` files (`v2`, 3 slots) and runs `env-secret check`.

What you do:

1. Run the command in your own terminal.
2. At the first prompt, the recovery-code prompt is masked and appears only as `*` (a package quirk — the label is hidden). Type or paste one recovery code and press Enter.
3. Enter a new password twice.
4. Save the three **new** recovery codes printed at the end. Old recovery codes stop working. The old password stops working too.
5. Tell the agent when it finishes.

Changing the password does not erase copies of old `.secret` files in Git history or backups. If secrets may have been exposed, rotate the actual credentials at their source.

## Using it manually without skill discovery

### Chat-only models (ChatGPT web, Claude web, any model without local tools)

Attach `SKILL.md` (and `REFERENCE.md` if the tool accepts multiple files) and send:

```text
You have the env-encryption skill. Follow its SKILL.md exactly.
You cannot run local commands, so give me one command at a time to run myself
and wait for my output. Never ask me to paste .env contents, passwords, or
recovery codes. Never suggest another encryption package.
```

The model guides you; you run every command in your own terminal. The encryption is still done by the official `env-secret` CLI.

### Direct CLI (any terminal, no agent)

Run these from your project root. `lock`, `unlock`, and `forget` must be run in a real interactive terminal.

```bash
# 1. Install the package (once per project). This may add .env and .env.local to .gitignore.
npm install --save-dev env-secret

# 2. Optional: ensure exact .gitignore lines exist (init preserves existing content)
npx env-secret init

# 3. Encrypt .env and/or .env.local
npx env-secret lock

# 4. Verify configuration and view status (no password needed)
npx env-secret check
npx env-secret status

# 5. Decrypt later (overwrites existing .env/.env.local without asking)
npx env-secret unlock

# 6. Recover with a recovery code and set a new password
npx env-secret forget
```

CLI reference:

| Command | Needs TTY? | What it does |
|---|---|---|
| `init` | No | Appends missing exact `.gitignore` lines `.env` and/or `.env.local`; preserves other lines. |
| `lock` | Yes | Encrypts present `.env` and/or `.env.local`; prints 3 recovery codes; leaves plaintext intact; replaces existing `.secret` files. |
| `unlock` | Yes | Decrypts present `.secret` files; writes plaintext; overwrites existing plaintext without prompting; leaves `.secret` files intact. |
| `forget` | Yes | Takes one recovery code and a new password; re-encrypts all `.secret` files and issues new recovery codes. |
| `status` | No | Reports plaintext presence, encrypted-file validity, and ignore rules without decrypting. |
| `check` | No | Exits 0 only when a valid `.secret` exists and `.env` and `.env.local` are exact `.gitignore` lines. |
| `help`, `version` | No | Usage and version output. |

The package is `env-secret` 1.0.1 (Node >= 20). This skill is built around the official CLI and does not reimplement its cryptography.

## How the skill protects you

These rules are enforced by `SKILL.md`:

- Never read, print, or attach `.env`, `.env.local`, `.env.*`, or `.secret` contents. `inspect.mjs` reports metadata only.
- Never run `lock`, `unlock`, or `forget` from the agent shell. They require a real TTY, and the agent must not capture or log the output.
- Never print, capture, echo, or store passwords or recovery codes.
- Never overwrite without consent. Existing `.secret` files and existing plaintext at unlock time require explicit approval.
- Never delete or rename plaintext env files automatically.
- Never rewrite Git history, stage/commit, or edit `.gitignore` beyond the package's own commands without approval.
- Stop on failure and never report success that was not verified.
- Never send env contents to any external service, log, or AI tool.

## Supported files and package behavior

- Only `.env` ↔ `.env.secret` and `.env.local` ↔ `.env.local.secret` are supported.
- New encrypted files use the `ENVHIDE:v2` text format: Argon2id key derivation + AES-256-GCM, with three embedded recovery slots.
- There is no key file and no config file. The password exists only in your password manager or memory; recovery slots live inside each `.secret`.
- `env-secret check` requires exact trimmed `.gitignore` lines `.env` and `.env.local`. A broad `.env*` pattern does **not** satisfy `check`, and it also causes Git to ignore `.env.secret` and `.env.local.secret`.
- `env-secret unlock` writes all decrypted files only after every file decrypts successfully. A wrong password or corrupt `.secret` writes nothing.
- Writes are atomic (temp file in the same directory, then rename); POSIX mode is `0600`. Windows mode bits are nominal.
- `npm install` triggers the package postinstall, which appends missing `.env`/`.env.local` lines to `.gitignore`.
- `env-secret version` prints `1.0.0` even for installed version `1.0.1`; the preflight reads the real version from `node_modules/env-secret/package.json`.

Source-verified details, exact error messages, and crypto parameters are in [REFERENCE.md](REFERENCE.md).

## Git workflow

After a verified `lock`:

```bash
git add .gitignore .env.secret .env.local.secret
git commit -m "Add encrypted environment configuration"
```

- Include `.gitignore` only if it changed.
- Never add `.env` or `.env.local`.
- If plaintext files are already tracked, remove them from the index **after approval** and rotate any secrets that were committed:
  ```bash
  git rm --cached .env .env.local
  ```
- If `.env*` in `.gitignore` hides your `.secret` files, ask the agent to help add exceptions with approval:
  ```gitignore
  !.env.secret
  !.env.local.secret
  ```
- The skill reports suggested Git commands; it does not stage or commit for you.

## Troubleshooting

| Symptom / message | Meaning | Fix |
|---|---|---|
| `A TTY is required to enter a password securely.` (exit 2) | `lock`, `unlock`, or `forget` ran without a real terminal. | Run the command yourself in an interactive terminal, not through the agent shell. |
| `No .env or .env.local file found.` (exit 1) | Nothing to encrypt. | Create `.env` or `.env.local`; other variants are unsupported. |
| `No .env.secret or .env.local.secret file found.` (exit 1) | Nothing to decrypt. | Run the lock workflow first. |
| `Invalid password or corrupted secret file.` (exit 1) | Wrong password, wrong recovery code, or a tampered/corrupt `.secret`. Nothing was written. | Recheck the password. If lost, use `forget` with a recovery code. Never hand-edit `.secret`. |
| `Passwords do not match.` or `Password must not be empty.` (exit 2) | Typo at the confirm prompt or empty password. Nothing was written. | Re-run the command. |
| `Encryption verification failed.` (exit 1) | The package's decrypt-and-compare self-check failed during `lock`. | Do not commit the output. Retry; if it repeats, stop and report. |
| `Environment configuration check failed.` (exit 1) | No valid `.secret`, or `.env`/`.env.local` are not exact `.gitignore` lines. | Run `inspect.mjs` to see which condition failed, fix it, and re-check. |
| `.secret` files are ignored by Git | A broad pattern such as `.env*` hides them. | Add `!.env.secret` and `!.env.local.secret` with approval, or narrow the pattern. |
| `Unable to safely write output file.` (exit 1) | Atomic write failed (permissions, disk, rename). | Fix permissions/disk space and retry. No partial output is left. |
| `forget` shows `*` instead of `Enter recovery code:` | Known package quirk: the recovery prompt is masked by the password filter. | Type or paste the recovery code at `*` and press Enter. |
| `npx` / `env-secret` not found | Node.js is missing/old, or `env-secret` is not installed in the project. | Confirm `node --version` is 20+, then run the install command from the table above. |
| Agent does not use the skill | Skill folder not in a discovered path, or tool lacks skill support. | Check the install path for your tool, restart the agent, or use project-level install / manual mode. |

## Limitations and security model

- Only `.env` and `.env.local` are supported. Other `.env.*` variants are reported, not encrypted.
- Password and recovery codes are never stored by env-secret or the skill. Losing both makes decryption impossible.
- Recovery codes are shown once at `lock`/`forget` time. Save all three.
- Re-locking replaces `.secret` files and rotates recovery codes; old codes stop working.
- Old `.secret` files in Git history or backups keep their old recovery slots. Rotating the password does not revoke secrets already exposed in history; rotate the actual credentials at the source.
- Anyone with a `.secret` file can attempt offline password guesses against Argon2id. Use a long, unique password.
- `lock` leaves plaintext on disk. Remove plaintext only after you have verified `unlock` works and have backed up your password/recovery codes.
- `unlock` overwrites existing plaintext without prompting; the skill gates this behind explicit approval, but direct CLI use does not.
- `check` requires exact `.gitignore` lines `.env` and `.env.local`; a `.env*` glob alone fails the check and hides `.secret` files.
- Windows file mode bits are nominal (`0600` is enforced on POSIX).
- `env-secret` 1.0.1 facts were verified against the published npm tarball; if the package changes, review [REFERENCE.md](REFERENCE.md) before relying on old behavior.

## Repository layout

```text
env-secret-skill/
├── README.md          # This guide: install and usage
├── SKILL.md           # The skill itself: triggers, ground rules, agent workflows
├── PORTABILITY.md     # Installing across tools, manual mode, project pointers
├── REFERENCE.md       # Source-verified package facts, format, errors, test evidence
├── inspect.mjs        # Read-only preflight inspector (never prints env values)
└── selftest.mjs       # Assert-based self-check for the inspector
```

Keep these files together when installing. `SKILL.md` refers to `inspect.mjs`, `REFERENCE.md`, and `PORTABILITY.md` by name relative to the skill directory.

## Testing

- `node selftest.mjs` — verifies the inspector reports metadata, formats, recovery-slot counts, unsupported variants, and Git ignore state without leaking seeded fake secret values. Exit 0 and `PASS` expected.
- End-to-end verification against the real `env-secret@1.0.1` CLI through a Windows pseudo-terminal: 57/57 checks passed (lock, check, status, Git add/commit, unlock, wrong password, invalid recovery code, relock, forget recovery, final verification). Only temporary fake values were used; artifacts were removed. Details are recorded in [REFERENCE.md](REFERENCE.md).
