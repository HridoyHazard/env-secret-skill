#!/usr/bin/env node
// Safe "commit and push" helper for the env-encryption skill.
// Stages only vetted paths, refuses plaintext env files, recovery codes, private
// keys and secret-looking content, then commits and pushes. Never force-pushes.
// Never prints file contents, env values, passwords, or recovery codes.
import { spawnSync } from "node:child_process";
import { access, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cwd, stderr, stdout } from "node:process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const USAGE =
  "Usage: node git.mjs <check|commit-push> [--message <text>] [--no-push] [--remote <name>] [--allow-stale]";
const ENV_FILES = [".env", ".env.local"];
const RECOVERY_FILE = ".env-secret-recovery.json";
const IGNORE_LINES = [".env", ".env.local", RECOVERY_FILE];
const TEMPLATE = /\.(example|sample|template|dist)$/i;
const KEY_FILE = /\.(pem|key|p12|pfx|jks|keystore)$/i;
const SECRET_RULES = [
  ["private key block", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["AWS access key id", /\bAKIA[0-9A-Z]{16}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ["env-secret recovery code", /envsecret-[A-Za-z0-9_-]{16,}/],
];

class GitError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command !== "check" && command !== "commit-push") throw new GitError(USAGE, 2);
  const opts = { command, message: null, push: true, remote: null, allowStale: false };
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === "--no-push" && opts.push) opts.push = false;
    else if (flag === "--allow-stale" && !opts.allowStale) opts.allowStale = true;
    else if (flag === "--message" && opts.message === null && i + 1 < rest.length) {
      opts.message = rest[(i += 1)];
    } else if (flag === "--remote" && opts.remote === null && i + 1 < rest.length) {
      opts.remote = rest[(i += 1)];
    } else throw new GitError(USAGE, 2);
  }
  if (opts.message !== null && opts.message.trim().length === 0) {
    throw new GitError("Commit message must not be empty.", 2);
  }
  if (opts.remote !== null && !/^[A-Za-z0-9._-]+$/.test(opts.remote)) {
    throw new GitError("Invalid remote name.", 2);
  }
  return opts;
}

// Strip credentials from URLs and cap length before showing git's own messages.
function scrub(text) {
  const clean = text.replace(/(\w+:\/\/)[^@\s/]+@/g, "$1***@");
  return clean.split(/\r?\n/).filter(Boolean).slice(-12).join("\n");
}

function makeGit(root) {
  return (args, input) => {
    const result = spawnSync("git", args, {
      cwd: root,
      encoding: "utf8",
      input,
      maxBuffer: 512 * 1024 * 1024,
    });
    if (result.error?.code === "ENOENT") throw new GitError("git is not installed or not on PATH.");
    return { code: result.status ?? 1, out: result.stdout ?? "", err: result.stderr ?? "" };
  };
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

// Returns a reason string when a repo-relative path must never be committed.
function forbidden(path) {
  const parts = path.split("/");
  if (parts.includes("node_modules")) return null;
  const base = parts[parts.length - 1];
  if (base === RECOVERY_FILE) return "recovery codes file";
  if (/^\.env(\..+)?$/.test(base) && !base.endsWith(".secret") && !TEMPLATE.test(base)) {
    return "plaintext env file";
  }
  if (KEY_FILE.test(base) || /^id_(rsa|dsa|ecdsa|ed25519)$/.test(base)) return "private key file";
  return null;
}

const lines = (text) => text.split("\0").filter(Boolean);

function parseStatus(out) {
  const parts = out.split("\0");
  const entries = [];
  for (let i = 0; i < parts.length; i += 1) {
    const entry = parts[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    if (xy.includes("R") || xy.includes("C")) i += 1; // skip original path
    entries.push({ xy, path: entry.slice(3) });
  }
  return entries;
}

function parseEnvValues(text) {
  const values = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const match = raw.match(/^\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[1].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    // Skip short or plain-word values (hosts, modes, paths): too many false hits.
    if (value.length < 12) continue;
    if (/^[a-z/._:-]+$/.test(value) || /^https?:\/\/[^@\s]*$/.test(value)) continue;
    values.add(value);
  }
  return values;
}

async function collectEnvValues(root) {
  const values = new Set();
  let names = [];
  try {
    names = (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isFile() && forbidden(e.name) === "plaintext env file")
      .map((e) => e.name);
  } catch {
    // unreadable root
  }
  for (const name of names) {
    try {
      for (const value of parseEnvValues(await readFile(join(root, name), "utf8"))) values.add(value);
    } catch {
      // unreadable file
    }
  }
  return values;
}

// Scans unified-diff text. Reports file + rule only, never the matching line.
function scanDiff(diffText, envValues, password) {
  const findings = new Map();
  let file = null;
  let skip = false;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line.startsWith("+++ b/") ? line.slice(6) : null;
      skip = file === null || /\.secret$/.test(file);
      continue;
    }
    if (skip || !line.startsWith("+")) continue;
    const text = line.slice(1);
    for (const [rule, pattern] of SECRET_RULES) {
      if (pattern.test(text)) findings.set(`${file}|${rule}`, { file, rule });
    }
    if (password && password.length >= 4 && text.includes(password)) {
      findings.set(`${file}|ENV_SECRET_PASSWORD value`, { file, rule: "ENV_SECRET_PASSWORD value" });
    }
    for (const value of envValues) {
      if (text.includes(value)) {
        findings.set(`${file}|value from a local env file`, { file, rule: "value from a local env file" });
        break;
      }
    }
  }
  return [...findings.values()];
}

function describeFindings(findings) {
  return findings.map((f) => `  - ${f.file}: ${f.rule}`).join("\n");
}

async function loadApi(root) {
  try {
    const require = createRequire(join(root, "package.json"));
    return await import(pathToFileURL(require.resolve("env-secret")).href);
  } catch {
    return null;
  }
}

async function ensureGitignore(root, wanted, apply) {
  const path = join(root, ".gitignore");
  let content = "";
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const present = new Set(content.split(/\r?\n/).map((l) => l.trim()));
  const missing = wanted.filter((l) => !present.has(l));
  if (missing.length === 0) return [];
  if (apply) {
    const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
    await writeFile(path, `${content}${prefix}${missing.join("\n")}\n`);
  }
  return missing;
}

function autoMessage(names) {
  const isSecret = (n) => /\.env(\.local)?\.secret$/.test(n);
  const hasSecret = names.some(isSecret);
  if (names.every((n) => isSecret(n) || n === ".gitignore")) {
    return "Update encrypted environment files";
  }
  const areas = [
    ...new Set(names.filter((n) => !isSecret(n)).map((n) => (n.includes("/") ? n.split("/")[0] : "project files"))),
  ];
  const shown = areas.slice(0, 3).join(", ") + (areas.length > 3 ? " and more" : "");
  const count = names.length;
  return `Update ${shown} (${count} file${count === 1 ? "" : "s"})${hasSecret ? " and encrypted env" : ""}`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const apply = opts.command === "commit-push";
  const password = process.env.ENV_SECRET_PASSWORD ?? "";

  const probe = makeGit(cwd());
  const top = probe(["rev-parse", "--show-toplevel"]);
  if (top.code !== 0) throw new GitError("Not inside a Git repository.");
  const root = top.out.trim();
  const git = makeGit(root);
  const say = (text) => stdout.write(`${text}\n`);
  say(`Repository: ${root}`);

  // 1. Branch and remote.
  const branchRes = git(["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branchRes.code !== 0) throw new GitError("Detached HEAD. Check out a branch first.");
  const branch = branchRes.out.trim();
  const remotes = git(["remote"]).out.split(/\r?\n/).filter(Boolean);
  const upstream = git(["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]);
  const hasUpstream = upstream.code === 0;
  let remote = opts.remote ?? (hasUpstream ? upstream.out.trim().split("/")[0] : remotes.includes("origin") ? "origin" : remotes[0]);
  // A missing remote only blocks an actual commit-push; check stays a read-only report.
  if (apply && opts.push && (!remote || !remotes.includes(remote))) {
    throw new GitError("No Git remote configured. Add one first (git remote add origin <url>) or use --no-push.");
  }
  if (remote && !remotes.includes(remote)) remote = null;
  const remoteSpec = remote ? `--remotes=${remote}` : "--remotes";
  say(`Branch: ${branch}  Remote: ${remote ?? "none"}${hasUpstream ? "" : " (no upstream yet)"}`);
  const hasHead = git(["rev-parse", "--verify", "-q", "HEAD"]).code === 0;

  // 2. Plaintext secrets already staged or tracked: stop, do not touch history.
  const preStaged = lines(git(["diff", "--cached", "--name-only", "-z"]).out);
  const preBad = preStaged.filter((p) => forbidden(p));
  if (preBad.length > 0) {
    throw new GitError(
      `Sensitive files are already staged:\n${preBad.map((p) => `  - ${p} (${forbidden(p)})`).join("\n")}\nUnstage them yourself (git restore --staged -- <path>) and run again.`,
    );
  }
  const tracked = hasHead ? lines(git(["ls-tree", "-r", "--name-only", "-z", "HEAD"]).out) : [];
  const trackedBad = tracked.filter((p) => forbidden(p));
  if (trackedBad.length > 0) {
    throw new GitError(
      `Sensitive files are already tracked by Git:\n${trackedBad
        .map((p) => `  - ${p} (${forbidden(p)})`)
        .join("\n")}\nStop. With your approval run: git rm --cached -- <paths>, then rotate any secret that was committed. History is not rewritten by this helper.`,
    );
  }

  // 2b. Secret-looking content already staged by the user: stop before changing anything.
  const envValues = await collectEnvValues(root);
  const preStagedFindings = scanDiff(
    git(["diff", "--cached", "-U0", "--no-color", "--no-ext-diff"]).out,
    envValues,
    password,
  );
  if (preStagedFindings.length > 0) {
    throw new GitError(
      `Secret-looking content in the staged diff:\n${describeFindings(preStagedFindings)}\nUnstage or fix those files yourself and run again.`,
    );
  }

  // 3. .gitignore: plaintext ignored, encrypted files allowed.
  const addedIgnore = await ensureGitignore(root, IGNORE_LINES, apply);
  if (addedIgnore.length > 0) say(`${apply ? "Added to" : "Missing from"} .gitignore: ${addedIgnore.join(", ")}`);

  const untracked = lines(git(["ls-files", "-o", "--exclude-standard", "-z"]).out);
  const loosePlain = untracked.filter((p) => forbidden(p) === "plaintext env file");
  if (loosePlain.length > 0) {
    const entries = loosePlain.map((p) => `/${p}`);
    const added = await ensureGitignore(root, entries, apply);
    if (added.length > 0) say(`${apply ? "Ignored" : "Would ignore"} unsupported plaintext env files: ${added.join(", ")}`);
  }

  const secretNames = ENV_FILES.map((n) => `${n}.secret`);
  const presentSecrets = [];
  for (const name of secretNames) if (await exists(join(root, name))) presentSecrets.push(name);
  const ignoredSecrets = presentSecrets.filter((n) => git(["check-ignore", "-q", "--", n]).code === 0);
  if (ignoredSecrets.length > 0) {
    const negations = ignoredSecrets.map((n) => `!${n}`);
    await ensureGitignore(root, negations, apply);
    const still = apply ? ignoredSecrets.filter((n) => git(["check-ignore", "-q", "--", n]).code === 0) : ignoredSecrets;
    if (apply) {
      if (still.length > 0) {
        throw new GitError(`Encrypted files are still ignored by Git: ${still.join(", ")}. Fix .gitignore manually.`);
      }
      say(`Allowed encrypted files in .gitignore: ${negations.join(", ")}`);
    } else {
      say(`Warning: encrypted files are ignored by .gitignore: ${ignoredSecrets.join(", ")} (commit-push would add exceptions).`);
    }
  }

  // 4. Encrypted files exist, are valid, and are not older than their plaintext.
  const api = await loadApi(root);
  for (const name of ENV_FILES) {
    const plain = join(root, name);
    const secret = join(root, `${name}.secret`);
    const hasPlain = await exists(plain);
    const hasSecret = await exists(secret);
    if (hasPlain && !hasSecret) {
      throw new GitError(`${name} exists but ${name}.secret does not. Lock the environment first so only the encrypted copy is pushed.`);
    }
    if (!hasSecret) continue;
    const text = await readFile(secret, "utf8");
    let valid = /^ENVHIDE:v[12]\r?\n/.test(text);
    if (valid && api) {
      try {
        api.parseEncryptedEnv(text);
      } catch {
        valid = false;
      }
    }
    if (!valid) throw new GitError(`${name}.secret is not a valid env-secret file. Restore a trusted copy; do not commit it.`);
    say(`Encrypted ${name}.secret: valid${api ? "" : " (header check only; env-secret not installed)"}`);
    if (hasPlain) {
      const [p, s] = await Promise.all([stat(plain), stat(secret)]);
      if (p.mtimeMs > s.mtimeMs + 2000 && !opts.allowStale) {
        throw new GitError(
          `${name} was modified after ${name}.secret, so the encrypted copy may be out of date. Re-lock (auto.mjs lock --overwrite --prompt) and retry, or pass --allow-stale if the values did not change.`,
        );
      }
    }
  }

  // Read-only scan of commits not yet on the remote. Used by check and before
  // every push. Without any remote there is nothing "about to be pushed".
  const scanOutgoing = () => {
    if (remotes.length === 0) return;
    const outgoing = git(["log", "--name-only", "--pretty=format:", "-z", "HEAD", "--not", remoteSpec]);
    const outgoingBad = [...new Set(lines(outgoing.out).filter((p) => forbidden(p)))];
    if (outgoingBad.length > 0) {
      throw new GitError(
        `Unpushed commits contain sensitive files:\n${outgoingBad.map((p) => `  - ${p} (${forbidden(p)})`).join("\n")}\nNot pushed. History must be fixed by you; this helper never rewrites it.`,
      );
    }
    const history = git(["log", "-p", "-U0", "--no-color", "--no-ext-diff", "HEAD", "--not", remoteSpec]).out;
    const historyFindings = scanDiff(history, envValues, password);
    if (historyFindings.length > 0) {
      throw new GitError(`Unpushed commits contain secret-looking content:\n${describeFindings(historyFindings)}\nNot pushed.`);
    }
  };

  // 5. Work out what to stage.
  const status = parseStatus(git(["status", "--porcelain=v1", "-z", "--untracked-files=all"]).out);
  const toAdd = [...new Set(status.map((e) => e.path))];
  const blocked = toAdd.filter((p) => {
    if (!forbidden(p)) return false;
    // Check mode has not updated .gitignore yet. Plaintext env files the run
    // would auto-ignore (exact lines plus per-path entries) must not be
    // reported as a block, or check would fail where commit-push succeeds.
    if (!apply && (addedIgnore.includes(p.split("/").pop()) || loosePlain.includes(p))) return false;
    return true;
  });
  if (blocked.length > 0) {
    throw new GitError(
      `Refusing to stage sensitive files:\n${blocked.map((p) => `  - ${p} (${forbidden(p)})`).join("\n")}\nAdd them to .gitignore.`,
    );
  }
  say(`Changes to stage: ${toAdd.length} file(s)${preStaged.length ? `, already staged: ${preStaged.length}` : ""}`);
  if (!apply) {
    for (const p of toAdd.slice(0, 50)) say(`  ${p}`);
    if (toAdd.length > 50) say(`  ... and ${toAdd.length - 50} more`);
    if (opts.push) scanOutgoing();
    say("Check passed. Nothing was committed or pushed.");
    return;
  }

  // 6. Stage explicit paths, then inspect the staged result before committing.
  const preStagedSet = new Set(preStaged);
  const unstage = (paths) => {
    for (let i = 0; i < paths.length; i += 100) {
      const chunk = paths.slice(i, i + 100);
      if (hasHead) git(["reset", "-q", "HEAD", "--", ...chunk]);
      else git(["rm", "-q", "--cached", "--ignore-unmatch", "--", ...chunk]);
    }
  };
  // Undo only what this run staged; the user's own staging is left alone.
  const unstageThisRun = () => unstage(toAdd.filter((p) => !preStagedSet.has(p)));
  for (let i = 0; i < toAdd.length; i += 100) {
    const added = git(["add", "--", ...toAdd.slice(i, i + 100)]);
    if (added.code !== 0) {
      unstageThisRun();
      throw new GitError(`git add failed:\n${scrub(added.err)}`);
    }
  }
  const stagedNames = lines(git(["diff", "--cached", "--name-only", "-z"]).out);
  const stagedBad = stagedNames.filter((p) => forbidden(p));
  const diff = git(["diff", "--cached", "-U0", "--no-color", "--no-ext-diff"]).out;
  const findings = scanDiff(diff, envValues, password);
  if (stagedBad.length > 0 || findings.length > 0) {
    unstageThisRun();
    const parts = [];
    if (stagedBad.length) parts.push(`Sensitive files in the staged set:\n${stagedBad.map((p) => `  - ${p} (${forbidden(p)})`).join("\n")}`);
    if (findings.length) parts.push(`Secret-looking content in the staged diff:\n${describeFindings(findings)}`);
    throw new GitError(`${parts.join("\n")}\nStopped. Nothing was committed; the files this run staged were unstaged.`);
  }
  if (stagedNames.some((n) => secretNames.includes(n))) {
    say(`Staged encrypted files: ${stagedNames.filter((n) => secretNames.includes(n)).join(", ")}`);
  }

  // 7. Commit.
  const hasStaged = git(["diff", "--cached", "--quiet"]).code !== 0;
  let message = opts.message ?? autoMessage(stagedNames);
  const messageHits = scanDiff(`+++ b/message\n${message.split("\n").map((l) => `+${l}`).join("\n")}`, envValues, password);
  if (messageHits.length > 0) {
    unstageThisRun();
    throw new GitError("Commit message looks like it contains a secret.");
  }
  if (hasStaged) {
    const commit = git(["commit", "-m", message]);
    if (commit.code !== 0) {
      throw new GitError(`git commit failed:\n${scrub(commit.err || commit.out)}`);
    }
    const sha = git(["rev-parse", "--short", "HEAD"]).out.trim();
    say(`Committed ${sha}: ${message.split("\n")[0]} (${stagedNames.length} file(s))`);
  } else {
    say("Nothing new to commit.");
  }

  if (!opts.push) {
    // The unpushed-history gate is a push gate; it runs when you actually push.
    say("Push skipped (--no-push). Unpushed history is checked when you push.");
    return;
  }

  // 8. Check everything about to be pushed, including earlier local commits.
  scanOutgoing();

  // 9. Push. Plain push only: no force flags exist in this helper.
  const pushArgs = ["push", ...(hasUpstream ? [] : ["-u"]), remote, branch];
  const pushed = git(pushArgs);
  if (pushed.code !== 0) {
    const detail = scrub(pushed.err || pushed.out);
    const hint = /non-fast-forward|fetch first|rejected/i.test(detail)
      ? "\nThe remote has commits you do not have. Pull or rebase yourself; nothing was force-pushed."
      : "";
    throw new GitError(`git push failed:\n${detail}${hint}`);
  }
  const local = git(["rev-parse", "HEAD"]).out.trim();
  const remoteRef = git(["rev-parse", `${remote}/${branch}`]);
  if (remoteRef.code !== 0 || remoteRef.out.trim() !== local) {
    throw new GitError("Push reported success but the remote-tracking branch does not match HEAD. Verify manually.");
  }
  say(`Pushed ${local.slice(0, 7)} to ${remote}/${branch}`);
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  stderr.write(`Error: ${message}\n`);
  process.exitCode = error instanceof GitError ? error.exitCode : 1;
}
