# env-encryption

An agent skill for encrypting, decrypting, and checking project environment files with the official [`env-secret`](https://www.npmjs.com/package/env-secret) npm package (Argon2id + AES-256-GCM).

> This repository contains the **AI-agent skill**, not the encryption package itself. When you use the skill in a project, it installs and drives `env-secret` in that project. The skill never reimplements encryption and never substitutes another tool.

Works with any Agent Skills-compatible harness or model: Claude Code, OpenCode, Codex CLI, Cursor, GitHub Copilot, Gemini/Antigravity CLI, ChatGPT desktop, and chat-only assistants in manual mode. Model family does not matter; what matters is whether the tool can discover `SKILL.md` and run local shell commands.

## Contents

- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Automatic mode](#automatic-mode)
  - [Enable and disable](#enable-and-disable)
  - [Helper usage](#helper-usage)
  - [Recovery file](#recovery-file)
  - [Approval gates](#approval-gates)
  - [Verification](#verification)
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
- [Commit and push (GitHub workflow)](#commit-and-push-github-workflow)
- [Manual Git commands](#manual-git-commands)
- [Troubleshooting](#troubleshooting)
- [Limitations and security model](#limitations-and-security-model)
- [Repository layout](#repository-layout)
- [Testing](#testing)

## What it does

You ask your AI agent to lock, unlock, or check your env files. The skill tells the agent how to:

1. Inspect the project read-only without ever reading env values or secret files.
2. Install `env-secret` with the project's own package manager if needed.
3. Prepare `.gitignore` and flag risks such as tracked plaintext, ignored `.secret` files, existing `.secret` files, and unsupported `.env.*` variants.
4. Lock, unlock, or recover:
   - **Automatic mode** — when `ENV_SECRET_PASSWORD` is set in the environment the agent inherits, the agent runs the bundled helper, `node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite]`. The helper uses the official `env-secret` programmatic API, writes `.secret`, restored plaintext, and recovery-file outputs atomically (while appending `.gitignore` with a plain write), and saves the three recovery codes to a gitignored `.env-secret-recovery.json` that you must back up and the agent never reads.
   - **Prompt mode** — when `ENV_SECRET_PASSWORD` is unset, the agent runs the same helper with `--prompt`. A local masked password dialog opens on your desktop (Windows PowerShell form, macOS `osascript`, Linux `zenity`/`kdialog`), so no real TTY is needed and the password never enters chat, command arguments, or shell history. You can also set `ENV_SECRET_PASSWORD` for unattended runs.
   - **Manual fallback** — if no local password dialog is available (for example chat-only or headless surfaces), the agent hands you the exact interactive `env-secret` command to run in your own terminal, because `lock`, `unlock`, and `forget` require a real TTY for password prompts and (for `lock`) print recovery codes.
5. Verify the result with `node inspect.mjs` and `env-secret check`.
6. Report exactly what happened and the Git commands you may want to run next.

Supported file mappings (the complete scope of `env-secret`):

| Plaintext | Encrypted |
|---|---|
| `.env` | `.env.secret` |
| `.env.local` | `.env.local.secret` |

`.env.development`, `.env.production`, `.env.test`, `.env.example`, and other variants are reported as unsupported and are never renamed, copied, or encrypted.

## Requirements

- **Node.js 20 or newer** for `inspect.mjs`, `auto.mjs`, and the `env-secret` CLI.
- **Git** (recommended) for ignore/tracking checks and committing encrypted files.
- **`ENV_SECRET_PASSWORD` in your shell or system environment (or a CI secret)** for unattended automatic mode. Optional when you can use the local `--prompt` password dialog. It must be visible to the agent shell and must never be pasted into chat.
- **A desktop GUI session** for prompt mode (`--prompt`): Windows PowerShell, macOS `osascript`, or Linux `zenity`/`kdialog`.
- **A real interactive terminal** only for manual-fallback `lock`, `unlock`, and `forget`. These commands fail in agent shells or other non-TTY environments.
- **An Agent Skills-compatible agent with shell/file access** for the full workflow, or any chat model for manual guidance.

No global installation of `env-secret` is needed. The skill installs it into each project that uses it.

## Automatic mode

Automatic and prompt modes let the agent lock, unlock, and recover env files itself, without a TTY handoff, by running the bundled helper `auto.mjs`.

### Enable and disable

- Set `ENV_SECRET_PASSWORD` in the environment the agent inherits — your shell profile, harness environment, or CI secret — before starting the agent in the project. Restart the agent after changing it so new sessions inherit the value. Automatic mode is available when the preflight reports `passwordEnvSet: true`.
- When it is unset or empty, the agent uses `--prompt`: a local masked password dialog asks for the password. The password is not written to disk, command arguments, shell history, or chat; it exists only in helper memory for the run. Prompt mode needs a desktop GUI session and the platform prompt tool (Windows PowerShell, macOS `osascript`, Linux `zenity` or `kdialog`).
- If no local prompt is available, the skill falls back to manual fallback mode. Nothing else changes.
- The env var value is inherited by the agent shell; the agent never prints it. It is visible to same-user processes, child processes, and CI runners or logs that expose environment variables.
- Never paste the value into chat, an issue, or a commit. For CI and shared agent sessions, use the platform's secret store or `--prompt`.

### Helper usage

From the project root:

```bash
node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite] [--prompt]
```

- The helper resolves `env-secret` from the project (`createRequire` on the project's `package.json`), never from the skill folder, and uses only the package's official programmatic API for encryption, decryption, format parsing, and recovery slots. It never reimplements cryptography.
- It requires Node.js 20 or newer and a project where `env-secret` is installed (`npm install --save-dev env-secret` or the matching package-manager command).
- The password comes from `ENV_SECRET_PASSWORD` when set (it takes precedence over `--prompt`); otherwise `--prompt` opens the local masked dialog. There is no password argument and no chat prompt. If the variable is missing without `--prompt`, the helper exits 2 with `Error: Missing ENV_SECRET_PASSWORD. Set it in your environment before running.` and touches no files. Prompt failures exit 2 with `Error: Password prompt cancelled or unavailable.` (or `Error: Password prompt unavailable. Set ENV_SECRET_PASSWORD or run the interactive CLI in a terminal.` when no prompt tool exists); an empty entry exits 2 with `Error: Password must not be empty.`
- `.secret`, restored plaintext, and recovery-file writes are atomic (staged temp file in the target directory, mode `0600`, fsync, rename). `.gitignore` updates use the same atomic replace (temp file in the project root, fsync, rename) and preserve existing content and the file's mode (`0644` when created). Windows mode bits are nominal.
- The helper appends only the missing exact `.gitignore` lines `.env`, `.env.local`, and `.env-secret-recovery.json`; existing content is preserved.

### Recovery file

`lock` and `recover` save the three recovery codes to `.env-secret-recovery.json` at the project root:

```json
{ "version": 1, "createdAt": "<ISO-8601>", "codes": ["envsecret-...", "envsecret-...", "envsecret-..."] }
```

- The codes are stored in plaintext (not encrypted). The file is written with mode `0600` on POSIX; Windows mode bits are nominal.
- The helper adds it to `.gitignore`. It is the only saved copy of the codes in automatic/prompt mode, so back it up to your password manager. Never commit, share, or paste it, and never ask the agent to read it in chat — the agent reports its path only.
- Losing both the password and the recovery file/codes makes decryption impossible.

### Approval gates

| Command | Gate | What it means |
|---|---|---|
| `lock` | Fails if a matching `.secret` or `.env-secret-recovery.json` already exists | Re-running replaces those files and issues new recovery codes; old codes stop working. Add `--overwrite` only after explicit user approval. |
| `unlock` | Fails if a matching plaintext file already exists | `unlock` would overwrite it; add `--overwrite` only after explicit approval naming the files. |
| `recover` | Always requires `--overwrite` | Re-encrypts every `.secret` with the current password (`ENV_SECRET_PASSWORD` or the `--prompt` entry) as the new password, replaces all `.secret` files, and rotates the recovery file. Get approval first. |

- `lock` leaves plaintext untouched.
- `unlock` restores plaintext from `.secret` files without changing them.
- `recover` needs a valid recovery file. If it is missing or invalid, restore a backed-up copy to the project root or use the manual `forget` workflow; never paste a recovery code into chat.

### Verification

After any helper run the agent runs a fresh preflight (`inspect.mjs`) and `env-secret check`, and reports metadata only: created or restored file paths and sizes, format `v2`, 3 recovery slots, `.gitignore` lines, and (after `lock` or `recover`) that `.env-secret-recovery.json` exists — without reading it. It never prints env contents, the password, or codes.

## Installation

The repository root is the skill directory: `SKILL.md` sits beside `inspect.mjs`, `auto.mjs`, `REFERENCE.md`, and `PORTABILITY.md`. Clone the whole repository into a folder named `env-encryption` so the directory name matches the skill name.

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

Choose the path: automatic mode when `ENV_SECRET_PASSWORD` is set, prompt mode (the default) when it is unset, or manual fallback when no local password dialog is available.

### Automatic mode (`ENV_SECRET_PASSWORD` set)

1. Open a terminal in your **project root** (the folder containing `.env`) and set `ENV_SECRET_PASSWORD` outside the chat — in your shell profile, harness environment, or CI secret — before starting the agent.
2. Start your agent (Claude Code, OpenCode, Codex, Cursor, etc.) in that folder.
3. Ask:
   ```text
   Lock my .env file
   ```
   or, to force the skill explicitly:
   ```text
   Use the env-encryption skill to encrypt my environment files.
   ```
4. The agent runs the read-only preflight, installs `env-secret` into the project as a dev dependency if needed, and runs from the project root:
   ```bash
   node "<skill-dir>/auto.mjs" lock
   ```
   It stops first for explicit approval if any `.secret` file or `.env-secret-recovery.json` already exists; re-locking replaces them and rotates recovery codes.
5. The helper saves the three recovery codes to `.env-secret-recovery.json` and prints:
   ```text
   Locked .env -> .env.secret (v2, 3 recovery slots, 123 bytes)
   Locked .env.local -> .env.local.secret (v2, 3 recovery slots, 456 bytes)
   Recovery codes saved to .env-secret-recovery.json (back it up; do not commit; do not read it in chat).
   ```
   Back that file up to your password manager immediately. The agent reports its path only and never reads it.
6. The agent verifies with a fresh preflight and `env-secret check`, then reports the created `.secret` files. It will not print file contents.
7. When ready, commit only the encrypted files (and `.gitignore` if it changed):
   ```bash
   git add .gitignore .env.secret .env.local.secret
   git commit -m "Add encrypted environment configuration"
   ```

Example conversation (automatic mode):

> **You:** Encrypt my environment files.
>
> **Agent:** Found `.env` and `.env.local`. `env-secret` is installed and `ENV_SECRET_PASSWORD` is available, so I ran `auto.mjs lock`. It created `.env.secret` and `.env.local.secret` (ENVHIDE v2, 3 recovery slots each). The three recovery codes are in `.env-secret-recovery.json` at the project root — back that file up now; don't commit, share, or paste it. Plaintext files remain untouched. To commit:
> ```bash
> git add .gitignore .env.secret .env.local.secret
> git commit -m "Add encrypted environment configuration"
> ```

### Prompt mode (`ENV_SECRET_PASSWORD` not set)

This is the default when the env var is unset. No terminal handoff is needed.

1. Start your agent (Claude Code, OpenCode, Codex, Cursor, etc.) in your **project root** (the folder containing `.env`).
2. Ask:
   ```text
   Lock my .env file
   ```
   or, to force the skill explicitly:
   ```text
   Use the env-encryption skill to encrypt my environment files.
   ```
3. The agent runs the read-only preflight, installs `env-secret` if needed, then tells you a local masked password dialog will open and runs from the project root:
   ```bash
   node "<skill-dir>/auto.mjs" lock --prompt
   ```
   It stops first for explicit approval if any `.secret` file or `.env-secret-recovery.json` already exists.
4. Type the password into the dialog on your desktop. Do not paste it into chat. The dialog masks input; the password stays in helper memory for the run only. `lock` opens the dialog twice (enter, then confirm); if the two entries differ it stops with `Passwords do not match.` and writes nothing.
   The helper also finds the project root for you: from a subfolder of a Git repository it walks up to the nearest folder that holds `.env`, `.env.local`, or a `.secret` file.
5. The helper saves the three recovery codes to `.env-secret-recovery.json` and prints the same `Locked ...` lines as automatic mode. Back that file up to your password manager immediately. The agent reports its path only and never reads it.
6. The agent verifies with a fresh preflight and `env-secret check`, then reports the created `.secret` files. It will not print file contents.
7. When ready, commit only the encrypted files (and `.gitignore` if it changed):
   ```bash
   git add .gitignore .env.secret .env.local.secret
   git commit -m "Add encrypted environment configuration"
   ```

If the dialog is cancelled or unavailable, the agent reports the error and falls back to the manual terminal handoff below only when no local password dialog can be used.

### Manual fallback (no local password dialog)

Use this only on chat-only or headless surfaces where no local password dialog is available. If you can use the prompt dialog above, prefer it. You can also set `ENV_SECRET_PASSWORD` in the environment the agent inherits (shell profile, system environment, or CI secret), restart the agent, and ask again for automatic mode.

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

Example conversation (manual mode):

> **You:** Encrypt my environment files.
>
> **Agent:** Found `.env` and `.env.local`. `env-secret` is installed and `.gitignore` has the required lines. `ENV_SECRET_PASSWORD` is not set, so run this in your own terminal at the project root:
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

If your project uses pnpm, Yarn, or Bun, use the matching install command below. The agent runs the install command itself in automatic and prompt modes; the "Run the CLI" column is for manual fallback only (automatic/prompt modes use `auto.mjs` instead of the interactive CLI).

| Package manager | Install `env-secret` | Run the CLI (manual fallback only) |
|---|---|---|
| npm | `npm install --save-dev env-secret` | `npx env-secret <command>` |
| pnpm | `pnpm add -D env-secret` | `pnpm exec env-secret <command>` |
| Yarn | `yarn add -D env-secret` | `yarn env-secret <command>` |
| Bun | `bun add -d env-secret` | `bunx env-secret <command>` |

If the project has no `package.json`, the install fallback is `npm install --no-save env-secret`; in manual fallback only, run the CLI with `npx env-secret <command>`.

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
6. Stops if there is no `.env` or `.env.local`, or if any existing `.secret` file or `.env-secret-recovery.json` would be replaced. Re-locking replaces the `.secret` files, rotates recovery codes, and replaces the recovery file; old codes stop working. It asks for explicit approval before this.
7. Flags any plaintext env file already tracked by Git and suggests `git rm --cached .env .env.local` — but does not run it or rewrite Git history without approval.
8. Lists unsupported variants such as `.env.production` and clarifies they will not be encrypted.
9. Branches on `passwordEnvSet`:
   - **Automatic mode (`true`):** runs from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" lock
     ```
     It adds `--overwrite` only after the approval in step 6. On success the helper prints one `Locked <plaintext> -> <secret> (v2, 3 recovery slots, <bytes> bytes)` line per file and ends with `Recovery codes saved to .env-secret-recovery.json (back it up; do not commit; do not read it in chat).` If it fails, the agent reports the actual error and stops.
   - **Prompt mode (`false`):** tells you a local masked password dialog will open, then runs from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" lock --prompt
     ```
     It adds `--overwrite` only after the approval in step 6. You enter the password in the dialog, not in chat; success output matches automatic mode. If the dialog is cancelled or unavailable, the agent reports the error.
   - **Manual fallback:** only if no local password dialog is available, the agent hands you the interactive command and waits. It never runs `lock` itself, never captures output, and never asks you to paste your password or codes.
10. After the run, verifies:
    - `env-secret check` exits 0 with `Environment configuration check passed`.
    - Each expected `.secret` exists, is format `v2`, has 3 recovery slots, and is non-empty.
    - Each original plaintext has the same byte size and modification time as before.
    - In automatic or prompt mode, `.env-secret-recovery.json` exists at the project root (existence and path only, never read) and the helper reported success for every locked file.
11. Reports created `.secret` paths and sizes, reminds you plaintext remains by design, gives you Git commands to run yourself, and in automatic or prompt mode reminds you to back up `.env-secret-recovery.json`.

What you do (prompt or automatic mode):

1. In prompt mode, type your password into the local masked dialog on your desktop when it appears. Never paste it into chat.
2. Back up `.env-secret-recovery.json` to your password manager as soon as the agent reports it.
3. Optionally commit the encrypted files with the commands the agent suggests.

What you do (manual fallback):

1. Run the one-line command in a real terminal at the project root.
2. Enter your password twice. Use a long, unique password stored in a password manager.
3. Immediately save the three printed recovery codes. Each looks like `envsecret-<random>`. They are shown once; save all three.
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
3. Branches on `passwordEnvSet`:
   - **Automatic mode (`true`):** runs from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" unlock
     ```
     If it reports that existing plaintext files would be overwritten, the agent gets explicit approval naming those files (step 2), then re-runs with `--overwrite`. The helper decrypts every file in memory before writing, so a wrong password or corrupt `.secret` writes nothing, and it leaves the `.secret` files unchanged. On success it prints `Restored <file> (<bytes> bytes)` per restored file.
   - **Prompt mode (`false`):** tells you a local masked password dialog will open, then runs from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" unlock --prompt
     ```
     Approval for `--overwrite` works the same as automatic mode. You enter the password in the dialog, not in chat.
   - **Manual fallback:** only if no local password dialog is available, hands you the command:
     ```bash
     npx env-secret unlock
     ```
     (or the equivalent for your package manager), then waits for your confirmation.
4. Verifies that each restored plaintext exists and each `.secret` is unchanged (bytes and modification time), and that `env-secret check` still passes. It never displays decrypted contents.

What you do (prompt or automatic mode):

1. In prompt mode, enter your main password in the local masked dialog. It is never stored or shown in chat.
2. If you see `Invalid password or corrupted secret file.`, nothing was written. Recheck the password; if it is lost, use the recovery workflow.
3. In automatic or prompt mode you only approve an overwrite when the helper gates on existing plaintext; no terminal command is needed.

What you do (manual fallback):

1. Run the command in your own terminal at the project root.
2. Enter your main password once. Typing is masked; the password is never stored.
3. If you see `Invalid password or corrupted secret file.`, nothing was written. Recheck the password; if it is lost, use the recovery workflow.
4. Tell the agent when it finishes.

### Check status

Ask:

```text
Check the encryption status of my env files
```

This workflow is read-only. The agent runs `inspect.mjs`, `env-secret status`, and `env-secret check`. It does not install anything unless you ask, and it never runs `lock`, `unlock`, `forget`, or `auto.mjs`.

The report covers:

- Plaintext env files detected, including unsupported `.env.*` variants (flagged if they likely contain secrets).
- Encrypted files detected, with format (`v1`/`v2`) and recovery-slot count.
- Whether `env-secret` is installed and its real version; Node compatibility; `.gitignore` exact lines; package manager.
- Password source availability: preflight reports `passwordEnvSet`, a presence-only boolean. True means `ENV_SECRET_PASSWORD` is a non-empty string in the agent shell, so automatic mode uses it without a dialog; false means prompt mode (`--prompt` local dialog) or manual fallback. It does not prove the password is correct.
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
2. Branches on `passwordEnvSet`:
   - **Automatic mode (`true`):** explains that `recover` re-encrypts every `.secret` file with the current `ENV_SECRET_PASSWORD` value as the new password, replaces all `.secret` files, and rotates `.env-secret-recovery.json` (the old password and old recovery codes stop working). After explicit approval it runs from the project root:
     ```bash
     node "<skill-dir>/auto.mjs" recover --overwrite
     ```
     `recover` always requires `--overwrite`. On success the helper prints `Rotated <secret> (v2, 3 recovery slots, <bytes> bytes)` per file and ends with `Recovery codes saved to .env-secret-recovery.json (back it up; do not commit; do not read it in chat).`
     If the recovery file is missing or invalid, the helper reports `Recovery file .env-secret-recovery.json is missing or invalid. Restore a backed-up copy or use the manual env-secret forget workflow.` Restore a backed-up copy to the project root and retry, or fall back to the manual `forget` handoff with a backed-up recovery code. Never ask for the code in chat.
   - **Prompt mode (`false`):** same behavior, but the helper reads the recovery file internally and opens a local masked dialog asking for the new password; run:
     ```bash
     node "<skill-dir>/auto.mjs" recover --overwrite --prompt
     ```
     The password entered in the dialog becomes the new password. If the dialog is cancelled or unavailable, or the recovery file is missing/invalid, the agent reports the actual error.
   - **Manual fallback:** only if no local password dialog is available and you have a backed-up recovery code, hands you:
     ```bash
     npx env-secret forget
     ```
     It asks for one recovery code, then a new password twice, and prints three new recovery codes. Old recovery codes are revoked. Save the new codes.
     Quirk: the recovery-code prompt is masked and appears only as `*` instead of "Enter recovery code:". Type or paste the recovery code at that `*` prompt and press Enter. The new-password prompts display normally.
3. Verifies the new `.secret` files (`v2`, 3 slots) and runs `env-secret check`. In automatic or prompt mode, also reminds you to back up the rotated `.env-secret-recovery.json` (the agent does not read it).

What you do (prompt or automatic mode):

1. In prompt mode, type the new password into the local masked dialog when it appears.
2. Give explicit approval before the agent runs `recover --overwrite`.
3. Save the rotated `.env-secret-recovery.json` backup to your password manager.

What you do (manual fallback):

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

- Never read, print, or attach `.env`, `.env.local`, `.env.*`, `.secret`, or `.env-secret-recovery.json` contents. `inspect.mjs` reports metadata only.
- Never run the interactive `env-secret lock`, `unlock`, or `forget` from the agent shell. They require a real TTY, and the agent must not capture or log their output.
- Run only `auto.mjs` for lock/unlock/recover, which uses the official `env-secret` programmatic API and gets the password from `ENV_SECRET_PASSWORD` or a local masked `--prompt` dialog. It never prints the password or recovery codes, and never asks for the password in chat.
- Never print, capture, echo, or store passwords or recovery codes. The agent reports the `.env-secret-recovery.json` path only and never reads it.
- Never overwrite without consent. Existing `.secret` files, an existing recovery file, and existing plaintext at unlock time require explicit approval; `auto.mjs` enforces this with `--overwrite`, and `recover` always requires it.
- Never delete or rename plaintext env files automatically.
- Never rewrite Git history or force-push. Stage, commit, and push only through `git.mjs` and only when you ask. `env-secret init`, `auto.mjs`, and `git.mjs` may append only the documented ignore lines.
- Stop on failure and never report success that was not verified.
- Never send env contents to any external service, log, or AI tool.

## Supported files and package behavior

- Only `.env` ↔ `.env.secret` and `.env.local` ↔ `.env.local.secret` are supported.
- New encrypted files use the `ENVHIDE:v2` text format: Argon2id key derivation + AES-256-GCM, with three embedded recovery slots.
- There is no key file and no config file. `env-secret` itself stores neither the password nor recovery codes: the password exists only in your password manager, memory, `ENV_SECRET_PASSWORD` (for automatic mode), or transiently in `auto.mjs` memory after the local `--prompt` dialog; recovery slots live inside each `.secret`. Automatic and prompt modes additionally save the three recovery codes in plaintext in `.env-secret-recovery.json` — a backup of codes, not a key, config, or password.
- `env-secret check` requires exact trimmed `.gitignore` lines `.env` and `.env.local`. A broad `.env*` pattern does **not** satisfy `check`, and it also causes Git to ignore `.env.secret` and `.env.local.secret`.
- `env-secret unlock` writes all decrypted files only after every file decrypts successfully. A wrong password or corrupt `.secret` writes nothing.
- Writes are atomic (temp file in the same directory, then rename); POSIX mode is `0600`. Windows mode bits are nominal.
- `npm install` triggers the package postinstall, which appends missing `.env`/`.env.local` lines to `.gitignore`.
- `env-secret version` prints `1.0.0` even for installed version `1.0.1`; the preflight reads the real version from `node_modules/env-secret/package.json`.

Source-verified details, exact error messages, and crypto parameters are in [REFERENCE.md](REFERENCE.md).

## Commit and push (GitHub workflow)

After locking, say any of:

```text
Commit and push
Push my changes
Commit everything and push to GitHub
```

The agent runs the bundled helper `git.mjs`. You can also run it yourself from anywhere inside the repository:

```bash
node "<skill-dir>/git.mjs" check                          # read-only report, changes nothing
node "<skill-dir>/git.mjs" commit-push --message "Fix login redirect"
node "<skill-dir>/git.mjs" commit-push --no-push          # commit only
node "<skill-dir>/git.mjs" commit-push --remote upstream  # push to another remote
```

`check` runs the same guards read-only — including the content scan of already-staged changes and unpushed commits, and the same `.secret`/stale checks — without counting plaintext env files that `commit-push` would auto-ignore first, so a passing `check` matches what `commit-push` would do.

What `commit-push` does, in order. Any failed check stops the run with nothing pushed:

1. Finds the repository, branch, and remote (adds `-u` on the first push). Stops on a detached HEAD or when no remote exists.
2. Stops if a plaintext env file (`.env`, `.env.local`, `.env.production`, and so on), `.env-secret-recovery.json`, or a private key file (`*.pem`, `*.key`, `id_rsa`, ...) is already staged or tracked. Templates such as `.env.example` are allowed.
3. Keeps `.gitignore` correct: appends `.env`, `.env.local`, `.env-secret-recovery.json`, and the exact name of any unsupported plaintext variant it finds; adds `!.env.secret` / `!.env.local.secret` if a broad pattern such as `.env*` would hide the encrypted files.
4. Confirms each `.secret` is a valid env-secret file and stops if a plaintext env file has no encrypted copy. It also stops if `.env` is newer than `.env.secret` (the encrypted copy may be stale); lock again, or pass `--allow-stale` if the values did not change.
5. Stages explicit file paths only (never `git add .`), then inspects the staged diff for private keys, AWS, GitHub and Slack tokens, recovery codes, the current `ENV_SECRET_PASSWORD` value, and any long value copied from a local env file. Findings show the file and rule, never the value. On a finding it unstages only the paths it staged in that run (files you had already staged are left alone) and stops. The commit message is scanned the same way before committing.
6. Commits with your `--message`, or a generic one if you give none.
7. Re-checks every unpushed commit (including earlier local ones) for plaintext env files and secret-looking content, then runs a plain `git push` and confirms the remote branch now matches `HEAD`. With `--no-push` this unpushed-history re-check is skipped; it runs when you actually push.

It never force-pushes, pulls, rebases, rewrites history, or runs `git rm --cached` for you. If the remote has newer commits the push fails and tells you to pull or rebase yourself.

Your unsupported variants (`.env.production`, `.env.development`, `.env.test`) are never encrypted by `env-secret`. They stay local and ignored, so share them another way.

### Clone on another machine and unlock

```bash
git clone https://github.com/<you>/<repo>.git
cd <repo>
npm install                 # installs env-secret (saved as a dev dependency by lock)
```

The clone contains `.env.secret` and `.env.local.secret` but no plaintext. Then, with the skill installed on that machine, open your agent in the repository and say:

```text
Unlock my env
```

A masked password dialog opens; enter the password once. `.env` and `.env.local` are restored next to the encrypted files, and stay ignored by Git. Without the skill, run `npx env-secret unlock` in a real terminal.

### Set up a new development machine

1. Install Node.js 20 or newer and Git, and sign in to GitHub (SSH key or credential manager).
2. Install the skill for your agent (see [Installation](#installation)).
3. Clone the repository, run `npm install`, and say `Unlock my env`.
4. Keep the password in a password manager. `.env-secret-recovery.json` is created only on the machine that ran `lock`; it is never in Git, so copy it from your password manager only if you need `recover`.

## Manual Git commands

If you prefer to commit by hand, after a verified `lock`:

```bash
git add .gitignore .env.secret .env.local.secret
git commit -m "Add encrypted environment configuration"
```

- Include `.gitignore` only if it changed.
- Never add `.env` or `.env.local`.
- Never add `.env-secret-recovery.json`. The helper gitignores it and it contains the plaintext recovery codes.
- If `.env-secret-recovery.json` is missing from `.gitignore`, any successful `auto.mjs` run appends the exact line (re-running `lock` when `.secret` files or the recovery file exist hits the `--overwrite` gate until approved), or add the line with approval.
- If `.env-secret-recovery.json` was committed earlier, treat the recovery codes as exposed: remove it from the index and history with approval, stay safe by changing `ENV_SECRET_PASSWORD` and running `auto.mjs recover --overwrite` to rotate the password and recovery codes, and rotate any secrets that were exposed.
- If plaintext files are already tracked, remove them from the index **after approval** and rotate any secrets that were committed:
  ```bash
  git rm --cached .env .env.local
  ```
- If `.env*` in `.gitignore` hides your `.secret` files, ask the agent to help add exceptions with approval:
  ```gitignore
  !.env.secret
  !.env.local.secret
  ```
- For day-to-day commits prefer `git.mjs` (see above): it runs these checks for you. The agent never stages, commits, or pushes except through `git.mjs` and only when you ask.

## Troubleshooting

| Symptom / message | Meaning | Fix |
|---|---|---|
| `A TTY is required to enter a password securely.` (exit 2) | Manual-fallback `lock`, `unlock`, or `forget` ran without a real terminal. | Use `auto.mjs` with `--prompt` for a local password dialog, or run the command yourself in a real terminal. |
| `Missing ENV_SECRET_PASSWORD. Set it in your environment before running.` (exit 2) | `auto.mjs` ran without `--prompt` and found `ENV_SECRET_PASSWORD` unset or empty. Nothing was written. | Re-run with `--prompt` for the local password dialog, or set `ENV_SECRET_PASSWORD` in your own environment or CI secret and start a new agent session so the shell inherits it; never paste the value into chat. |
| `Password prompt cancelled or unavailable.` (exit 2) | The `auto.mjs --prompt` local password dialog was cancelled or could not open. Nothing was written. | Retry; if no desktop prompt is available, set `ENV_SECRET_PASSWORD` and start a new session, or use manual fallback in a real terminal. |
| `Password prompt unavailable. Set ENV_SECRET_PASSWORD or run the interactive CLI in a terminal.` (exit 2) | No supported prompt tool was found. Nothing was written. | Set `ENV_SECRET_PASSWORD` and start a new session, or use manual fallback. |
| `env-secret is not installed in this project. Install it first (for example: npm install --save-dev env-secret).` (exit 1) | `auto.mjs` could not resolve the project-local package. | Install it with the package-manager table, then retry. |
| `No .env or .env.local file found.` (exit 1) | Nothing to encrypt. | Create `.env` or `.env.local`; other variants are unsupported. |
| `No .env.secret or .env.local.secret file found.` (exit 1) | Nothing to decrypt or recover. | Run the lock workflow first. |
| `Existing ... would be replaced. Re-run with --overwrite only after explicit approval.` (exit 1) | `auto.mjs lock` found existing `.secret` file(s) or `.env-secret-recovery.json`. Nothing was written. | Approve the replacement (it rotates recovery codes), then re-run with `--overwrite`; otherwise use prompt mode or manual fallback. |
| `Existing ... would be overwritten. Re-run with --overwrite only after explicit approval.` (exit 1) | `auto.mjs unlock` found existing plaintext at a restore target. Nothing was written. | Approve, naming the files, then re-run with `--overwrite`; otherwise use prompt mode or manual fallback. |
| `recover replaces encrypted files and recovery codes. Re-run with --overwrite only after explicit approval.` (exit 1) | `auto.mjs recover` ran without `--overwrite`. Nothing was written. | Approve and run `recover --overwrite`. |
| `Recovery file .env-secret-recovery.json is missing or invalid. Restore a backed-up copy or use the manual env-secret forget workflow.` (exit 1) | `auto.mjs recover` could not read a valid recovery file. Nothing was written. | Restore a backed-up copy to the project root and retry, or use the manual `forget` workflow with a backed-up recovery code. |
| `Node.js 20 or newer is required.` (exit 1) | `auto.mjs` ran on an older Node.js. | Upgrade Node.js to 20 or newer. |
| `Verification failed for <file>.` (exit 1) | `auto.mjs` could not verify output it wrote. | Stop and report the failure; re-run the preflight before retrying. |
| `Invalid password or corrupted secret file.` (exit 1) | Wrong password, wrong recovery code, or a tampered/corrupt `.secret` (manual or automatic mode). Nothing was written; the helper decrypts everything in memory first. | Recheck the password. If lost, use `forget` or `auto.mjs recover` with a recovery code. Never hand-edit `.secret`. |
| `Passwords do not match.` or `Password must not be empty.` (exit 2) | Typo at the confirm prompt, or an empty password in the `--prompt` dialog or CLI prompt. Nothing was written. | Re-run and enter a non-empty password. |
| `Usage: node auto.mjs <lock\|unlock\|recover> [--overwrite] [--prompt]` (exit 2) | Bad command or flags. Nothing was written. | Use `lock`, `unlock`, or `recover`, optionally with `--overwrite` and/or `--prompt`. |
| `Encryption verification failed.` (exit 1) | The package's decrypt-and-compare self-check failed during `lock` or `recover`. | Do not commit the output. Retry; if it repeats, stop and report. |
| `Environment configuration check failed.` (exit 1) | No valid `.secret`, or `.env`/`.env.local` are not exact `.gitignore` lines. | Run `inspect.mjs` to see which condition failed, fix it, and re-check. |
| `.secret` files are ignored by Git | A broad pattern such as `.env*` hides them. | Add `!.env.secret` and `!.env.local.secret` with approval, or narrow the pattern. |
| `Unable to safely write output file.` (exit 1) | Staged atomic write of `.secret`, restored plaintext, or the recovery file failed (permissions, disk, rename). | Fix permissions/disk space and retry. No partial staged output is left. `.gitignore` writes are not staged: failures there surface the raw filesystem error with exit 1. |
| `forget` shows `*` instead of `Enter recovery code:` | Known package quirk: the recovery prompt is masked by the password filter. | Type or paste the recovery code at `*` and press Enter. |
| `npx` / `env-secret` not found | Node.js is missing/old, or `env-secret` is not installed in the project. | Confirm `node --version` is 20+, then run the install command from the table above. |
| Agent does not use the skill | Skill folder not in a discovered path, or tool lacks skill support. | Check the install path for your tool, restart the agent, or use project-level install / manual mode. |

## Limitations and security model

- Only `.env` and `.env.local` are supported. Other `.env.*` variants are reported, not encrypted.
- The helpers have no cross-process lock. Run one `auto.mjs` or `git.mjs` invocation at a time per project; concurrent runs could interleave writes or staging.
- `env-secret` itself never stores the password or recovery codes. The password exists in your password manager, memory, `ENV_SECRET_PASSWORD` (for automatic mode), or only transiently in `auto.mjs` memory after the local `--prompt` dialog; recovery slots are embedded in each `.secret`.
- Automatic and prompt modes also store all three recovery codes in plaintext in `.env-secret-recovery.json`, protected only by filesystem permissions (mode `0600` on POSIX; nominal on Windows) and `.gitignore`. Back it up, restrict access, and never commit, share, or paste it.
- `ENV_SECRET_PASSWORD` is visible to same-user processes, child processes, and CI runners or logs that expose environment variables. The helper does not write it to disk.
- With `--prompt`, the password is typed into a local masked dialog and never enters chat, command arguments, or shell history; it stays in helper memory for the run. Prompt mode requires a desktop GUI session: Windows PowerShell, macOS `osascript`, or Linux `zenity`/`kdialog`. Headless or chat-only surfaces use manual fallback.
- Losing both the password and the recovery file/codes makes decryption impossible.
- Recovery codes are shown once at manual `lock`/`forget` time. Save all three.
- Re-locking replaces `.secret` files and rotates recovery codes; old codes stop working. `recover` re-encrypts with the current password (`ENV_SECRET_PASSWORD` or the `--prompt` entry) as the new password and rotates the recovery file.
- Direct CLI `lock` and `forget` still print recovery codes once; automatic and prompt modes never print them and write them only to the recovery file.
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
├── common.mjs         # Shared constants and atomic file helpers used by the scripts
├── inspect.mjs        # Read-only preflight inspector (never prints env values)
├── auto.mjs           # Lock/unlock/recover helper (official API; env var or local --prompt dialog)
├── selftest.mjs       # Assert-based self-check for the inspector
├── auto-selftest.mjs  # Assert-based end-to-end self-check for auto.mjs
├── git.mjs            # Guarded commit-and-push helper (never force-pushes, never prints secrets)
└── git-selftest.mjs   # End-to-end self-check for git.mjs and auto.mjs prompt/root detection
```

Keep these files together when installing. `SKILL.md` refers to `inspect.mjs`, `auto.mjs`, `REFERENCE.md`, and `PORTABILITY.md` by name relative to the skill directory, and `auto.mjs`, `git.mjs`, and `inspect.mjs` import `common.mjs` from beside themselves, so that file must travel with them.

## Testing

- `node git-selftest.mjs` — builds a throwaway project with fake values and a local bare Git remote, installs `env-secret@1.0.1` (needs npm and network), and checks: password confirmation (mismatch and cancel), lock from a subfolder, commit and push of encrypted files only, plaintext and recovery file never committed or pushed, blocks on staged or tracked plaintext, private key files, secret-looking content, env values copied into code, the password value, stale `.secret`, missing `.secret`, corrupt `.secret`, plaintext in earlier unpushed commits, non-fast-forward push (never forced), unlock (wrong password, overwrite gate, restored mtime), and `check` as a faithful read-only predictor (it does not block plaintext env files that `commit-push` would auto-ignore, and it flags secret content the user already staged). The password-dialog checks use a fake `zenity` and run on POSIX only; they are skipped on Windows. Expect `PASS git-selftest`.
- `node selftest.mjs` — verifies the inspector reports metadata, formats, recovery-slot counts, unsupported variants, `passwordEnvSet`, and Git ignore state without leaking seeded fake secret values. Exit 0 and `PASS` expected.
- `node auto-selftest.mjs` — installs `env-secret@1.0.1` into a throwaway temp project (needs npm and network), then checks `auto.mjs` lock, unlock, recover, approval gates, recovery-code rotation, `--prompt` flag parsing/precedence with `ENV_SECRET_PASSWORD` set, file permissions (mode `0600` checks run on POSIX only; skipped on Windows), and that no fixture value, password, or recovery code leaks. The interactive password dialog itself is verified manually, not by this automated test. Uses fake values only and removes its temp directories. Exit 0 and `PASS auto: lock, unlock, recover; gates, rotation, no secret leaks` expected.
- End-to-end verification against the real `env-secret@1.0.1` CLI through a Windows pseudo-terminal (manual CLI PTY test): 57/57 checks passed (lock, check, status, Git add/commit, unlock, wrong password, invalid recovery code, relock, forget recovery, final verification). Only temporary fake values were used; artifacts were removed. Details are recorded in [REFERENCE.md](REFERENCE.md).
