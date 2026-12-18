# Portability guide

`env-encryption` is plain Markdown plus Node.js scripts. It is not tied to OpenCode or any model vendor. Any agent that supports the Agent Skills open standard (`SKILL.md` frontmatter) and can run shell commands can use the full workflow: automatic when `ENV_SECRET_PASSWORD` is set in its environment, a local masked password dialog (`--prompt`) when a desktop GUI is available, and manual fallback otherwise. Chat-only models can follow it in manual mode.

## Skill directories

| Tool | Global | Project |
|---|---|---|
| OpenCode | `~/.config/opencode/skills/` | `.opencode/skills/` |
| Claude Code | `~/.claude/skills/` | `.claude/skills/` |
| Codex CLI | `~/.codex/skills/` | `.agents/skills/` |
| Cursor | `~/.agents/skills/` or `~/.cursor/skills/` | `.agents/skills/` or `.cursor/skills/` |
| GitHub Copilot | `~/.copilot/skills/` | `.github/skills/` (also `.claude/skills/`, `.agents/skills/`) |
| Gemini / Antigravity CLI and other Agent Skills tools | `~/.agents/skills/` (Gemini also recognizes `.gemini/skills/`) | `.agents/skills/` (Gemini also recognizes `.gemini/skills/`) |
| ChatGPT desktop | Add the folder through the Skills/Plugins surface | Workspace skills if supported by your version |
| ChatGPT web, Claude web/mobile, any chat-only model | Not applicable | Not applicable — use manual mode |

`~` is your home directory. On Windows that is `C:\Users\<you>`. Clone the repository into a folder named `env-encryption` so the folder matches the skill name.

## Install

The repository root is the skill directory (`SKILL.md` is at the root). Clone it into the target skill directory:

```bash
git clone https://github.com/HridoyHazard/env-secret-skill.git "<skills-dir>/env-encryption"
```

PowerShell example for Claude Code:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.claude\skills" | Out-Null
git clone https://github.com/HridoyHazard/env-secret-skill.git "$env:USERPROFILE\.claude\skills\env-encryption"
```

Install for all common tools (PowerShell):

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

Install for all common tools (macOS / Linux):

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

Codex skips hidden entries and symlinks when scanning skills, so use a real clone (as above) rather than a symlink. Product skill paths can change; see README for full per-tool install and usage instructions.

## Project-level pointer for any agent

Add this to `AGENTS.md`, `CLAUDE.md`, or a Cursor rules file if an agent does not auto-discover the skill:

```markdown
## Environment files
For encrypting, decrypting, or checking env files, follow
`.agents/skills/env-encryption/SKILL.md`.
Never read, print, or commit plaintext `.env` files.
```

Install the skill into the matching project path first (for example `.claude/skills/env-encryption/` for Claude Code, `.opencode/skills/env-encryption/` for OpenCode, `.agents/skills/env-encryption/` for Codex/Cursor).

## Automatic mode

When `ENV_SECRET_PASSWORD` is set in the environment the agent shell inherits (your terminal environment, harness environment, or CI secret), the agent runs from the project root:

```bash
node "<skill-dir>/auto.mjs" lock|unlock|recover [--overwrite]
```

When `ENV_SECRET_PASSWORD` is unset or empty, the agent adds `--prompt`; the helper opens a local masked password dialog on your desktop (Windows PowerShell form, macOS `osascript`, Linux `zenity`/`kdialog`), so no TTY is needed and the password never enters chat. If no local prompt is available (chat-only or headless surfaces), the agent falls back to manual mode below.

The helper reads the password from `ENV_SECRET_PASSWORD` or the local `--prompt` dialog, uses the project-local `env-secret` package's official API for all encryption, decryption, and recovery, writes outputs atomically, never prints secrets, and saves recovery codes to gitignored `.env-secret-recovery.json` (back it up). `--overwrite` is passed only after you explicitly approve. Chat-only surfaces always use manual mode.

## Manual mode for chat-only models

ChatGPT web, Claude web/mobile, and similar surfaces cannot read your filesystem or run commands. Attach `SKILL.md` (and `REFERENCE.md` if the tool accepts multiple files) and send:

```text
You have the env-encryption skill. Follow its SKILL.md exactly.
You cannot run local commands, so give me one command at a time to run myself
and wait for my output. Never ask me to paste .env contents, passwords, or
recovery codes. Never suggest another encryption package.
```

You run `lock`, `unlock`, and `forget` in your own terminal at the project root. The model interprets the output you choose to share (never env contents, passwords, or codes) and guides the next step. Encryption is still performed by the official `env-secret` CLI.

## Requirements

- Node.js 20 or newer for `inspect.mjs`, `auto.mjs`, and the `env-secret` CLI.
- Git for the ignore/tracking safety checks.
- Automatic mode: an agent with shell and file access, `env-secret` installed in the project (the agent handles install), and `ENV_SECRET_PASSWORD` set in your environment or CI secret and visible to the agent shell (restart the agent after setting it). `auto.mjs` saves recovery codes to gitignored `.env-secret-recovery.json`; back it up. Never paste the env var value or recovery codes into chat.
- Prompt mode (`--prompt`): an agent with shell and file access, `env-secret` installed in the project, and a desktop GUI session with a supported prompt tool (Windows PowerShell, macOS `osascript`, Linux `zenity` or `kdialog`). The password is typed into a local masked dialog and never enters chat.
- Manual fallback: a real interactive terminal for `lock`, `unlock`, and `forget` (the agent hands these commands to you). Use only when no local password dialog is available.
- Chat-only tools can only guide.

## What "works everywhere" means

- The instructions, frontmatter, and scripts are portable across the Agent Skills format and across model vendors.
- Discovery is per tool: each harness reads its own skill directory from the table above.
- Local execution is per tool: coding agents and desktop apps with shell access can run automatic, prompt, or manual mode; web chat surfaces cannot and use manual mode.
- Automation uses `ENV_SECRET_PASSWORD` when it reaches the agent shell, or a local `--prompt` password dialog otherwise (when a desktop GUI is available); the skill uses no vendor-specific keychain or config.
- The encryption itself is always `env-secret`, whichever model or harness drives it.
