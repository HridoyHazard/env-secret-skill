#!/usr/bin/env node
// Automated lock helper for the env-encryption skill.
// Drives the project-local env-secret API instead of its interactive CLI.
// Never prints file contents, the password, or recovery-code values.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { open, access, readFile, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cwd, stderr, stdout } from "node:process";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const ENV_FILES = [".env", ".env.local"];
const RECOVERY_FILE = ".env-secret-recovery.json";
const IGNORE_LINES = [".env", ".env.local", RECOVERY_FILE];
const USAGE = "Usage: node auto.mjs <lock|unlock|recover> [--overwrite] [--prompt]";
const PROMPT_LABEL = "Enter env encryption password:";
const CONFIRM_LABEL = "Confirm env encryption password:";

const secretName = (name) => `${name}.secret`;

class AutoError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = "AutoError";
    this.exitCode = exitCode;
  }
}

async function loadEnvSecret(root) {
  try {
    const require = createRequire(join(root, "package.json"));
    const entry = require.resolve("env-secret");
    return await import(pathToFileURL(entry).href);
  } catch {
    throw new AutoError(
      "env-secret is not installed in this project. Install it first (for example: npm install --save-dev env-secret).",
      1,
    );
  }
}

async function writeFilesAtomically(entries) {
  const staged = [];
  try {
    for (const entry of entries) {
      const temp = join(dirname(entry.path), `.${randomBytes(12).toString("hex")}.env-secret.tmp`);
      const handle = await open(temp, "wx", entry.mode ?? 0o600);
      staged.push({ temp, target: entry.path });
      try {
        await handle.writeFile(entry.data);
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    for (const { temp, target } of staged) await rename(temp, target);
  } catch {
    for (const { temp } of staged) await unlink(temp).catch(() => {});
    throw new AutoError("Unable to safely write output file.", 1);
  }
}

async function hasIgnoreLines(root) {
  try {
    const lines = (await readFile(join(root, ".gitignore"), "utf8"))
      .split(/\r?\n/)
      .map((line) => line.trim());
    return IGNORE_LINES.every((line) => lines.includes(line));
  } catch {
    return false;
  }
}

async function ensureIgnoreLines(root) {
  const path = join(root, ".gitignore");
  let content = null;
  try {
    content = await readFile(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (content === null) {
    await writeFile(path, `${IGNORE_LINES.join("\n")}\n`, { mode: 0o644 });
    return;
  }
  const present = new Set(content.split(/\r?\n/).map((line) => line.trim()));
  const missing = IGNORE_LINES.filter((line) => !present.has(line));
  if (missing.length === 0) return;
  const prefix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  await writeFile(path, `${content}${prefix}${missing.join("\n")}\n`);
}

function countRecoverySlots(text) {
  return (text.match(/^slot[1-3]Data=/gm) ?? []).length;
}

function parseArgs(argv) {
  const [command, ...flags] = argv;
  if (command !== "lock" && command !== "unlock" && command !== "recover") {
    throw new AutoError(USAGE, 2);
  }
  let overwrite = false;
  let prompt = false;
  for (const flag of flags) {
    if (flag === "--overwrite" && !overwrite) overwrite = true;
    else if (flag === "--prompt" && !prompt) prompt = true;
    else throw new AutoError(USAGE, 2);
  }
  return { command, overwrite, prompt };
}

function buildRecoveryFile(codes) {
  return `${JSON.stringify({ version: 1, createdAt: new Date().toISOString(), codes }, null, 2)}\n`;
}

async function readRecoveryFile(root) {
  try {
    const data = JSON.parse(await readFile(join(root, RECOVERY_FILE), "utf8"));
    if (
      typeof data !== "object" ||
      data === null ||
      data.version !== 1 ||
      !Array.isArray(data.codes) ||
      data.codes.length !== 3 ||
      new Set(data.codes).size !== 3 ||
      !data.codes.every((code) => typeof code === "string" && code.length > 0)
    ) {
      throw new Error("invalid recovery file");
    }
    return data;
  } catch {
    throw new AutoError(
      "Recovery file .env-secret-recovery.json is missing or invalid. Restore a backed-up copy or use the manual env-secret forget workflow.",
      1,
    );
  }
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

// Project root detection. Only searches inside a Git work tree: walks from the
// start directory up to the repository root and picks the nearest directory
// that holds .env, .env.local, or a matching .secret file. Outside a Git
// repository, or when nothing is found, the start directory is the root.
// Never looks above the repository root, so stray files elsewhere are ignored.
async function findProjectRoot(start) {
  const chain = [];
  let dir = start;
  let inRepo = false;
  for (;;) {
    chain.push(dir);
    if (await exists(join(dir, ".git"))) {
      inRepo = true;
      break;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (!inRepo) return start;
  const names = [...ENV_FILES, ...ENV_FILES.map(secretName)];
  for (const candidate of chain) {
    for (const name of names) {
      if (await exists(join(candidate, name))) return candidate;
    }
  }
  return start;
}

async function lockFiles(root, api, password, overwrite) {
  const present = [];
  for (const name of ENV_FILES) {
    if (await exists(join(root, name))) present.push(name);
  }
  if (present.length === 0) throw new AutoError("No .env or .env.local file found.", 1);

  const existing = [];
  for (const name of [...present.map(secretName), RECOVERY_FILE]) {
    if (await exists(join(root, name))) existing.push(name);
  }
  if (existing.length > 0 && !overwrite) {
    throw new AutoError(
      `Existing ${existing.join(", ")} would be replaced. Re-run with --overwrite only after explicit approval.`,
      1,
    );
  }

  const items = [];
  for (const name of present) {
    const value = await readFile(join(root, name));
    const secret = await api.encryptEnv(value, password);
    const verified = (await api.decryptEnv(secret, password)).equals(value);
    if (!verified) throw new AutoError("Encryption verification failed.", 1);
    items.push({ name, value, secret });
  }

  const codes = [...api.generateRecoveryCodes()];
  const outputs = [];
  for (const item of items) {
    outputs.push({
      path: join(root, secretName(item.name)),
      data: await api.attachRecoverySlots(item.secret, password, codes),
    });
  }
  outputs.push({
    path: join(root, RECOVERY_FILE),
    data: buildRecoveryFile(codes),
  });

  await ensureIgnoreLines(root);
  await writeFilesAtomically(outputs);

  for (const item of items) {
    const name = secretName(item.name);
    let text;
    let size;
    try {
      text = await readFile(join(root, name), "utf8");
      size = (await stat(join(root, name))).size;
      const parsed = api.parseEncryptedEnv(text);
      const decrypted = (await api.decryptEnv(text, password)).equals(item.value);
      if (parsed.version !== 2 || countRecoverySlots(text) !== 3 || !decrypted) {
        throw new Error("verification mismatch");
      }
    } catch {
      throw new AutoError(`Verification failed for ${name}.`, 1);
    }
    stdout.write(`Locked ${item.name} -> ${name} (v2, 3 recovery slots, ${size} bytes)\n`);
  }
  if (!(await hasIgnoreLines(root))) throw new AutoError("Verification failed for .gitignore.", 1);
  stdout.write(
    `Recovery codes saved to ${RECOVERY_FILE} (back it up; do not commit; do not read it in chat).\n`,
  );
}

async function unlockFiles(root, api, password, overwrite) {
  const present = [];
  for (const name of ENV_FILES) {
    if (await exists(join(root, secretName(name)))) present.push(name);
  }
  if (present.length === 0) {
    throw new AutoError("No .env.secret or .env.local.secret file found.", 1);
  }

  // Decrypt everything in memory first so a bad password or corrupt secret
  // leaves every file on disk untouched.
  const decrypted = [];
  for (const name of present) {
    const value = await api.decryptEnv(await readFile(join(root, secretName(name))), password);
    decrypted.push({ name, value });
  }

  const conflicts = [];
  for (const { name } of decrypted) {
    if (await exists(join(root, name))) conflicts.push(name);
  }
  if (conflicts.length > 0 && !overwrite) {
    throw new AutoError(
      `Existing ${conflicts.join(", ")} would be overwritten. Re-run with --overwrite only after explicit approval.`,
      1,
    );
  }

  await ensureIgnoreLines(root);
  await writeFilesAtomically(decrypted.map(({ name, value }) => ({ path: join(root, name), data: value })));

  // Give each restored file its .secret's mtime so a later edit shows up as
  // "plaintext newer than encrypted" (git.mjs uses this to flag a stale .secret).
  for (const { name } of decrypted) {
    try {
      const info = await stat(join(root, secretName(name)));
      await utimes(join(root, name), info.atime, info.mtime);
    } catch {
      // best effort
    }
  }

  for (const { name, value } of decrypted) {
    let restored;
    try {
      restored = (await readFile(join(root, name))).equals(value);
    } catch {
      restored = false;
    }
    if (!restored) throw new AutoError(`Verification failed for ${name}.`, 1);
    stdout.write(`Restored ${name} (${value.length} bytes)\n`);
  }
  if (!(await hasIgnoreLines(root))) throw new AutoError("Verification failed for .gitignore.", 1);
}

async function recoverFiles(root, api, password, overwrite) {
  if (!overwrite) {
    throw new AutoError(
      "recover replaces encrypted files and recovery codes. Re-run with --overwrite only after explicit approval.",
      1,
    );
  }

  const sources = [];
  for (const name of ENV_FILES) {
    if (await exists(join(root, secretName(name)))) sources.push(name);
  }
  if (sources.length === 0) {
    throw new AutoError("No .env.secret or .env.local.secret file found.", 1);
  }

  const recovery = await readRecoveryFile(root);
  const firstText = await readFile(join(root, secretName(sources[0])), "utf8");
  if (countRecoverySlots(firstText) !== 3) {
    throw new AutoError(
      `${secretName(sources[0])} has no recovery slots; recovery is impossible from it.`,
      1,
    );
  }
  const oldPassword = await api.recoverPasswordFromSecret(firstText, recovery.codes[0]);

  // Decrypt everything in memory first so a failure leaves every file untouched.
  const values = [];
  for (const name of sources) {
    const value = await api.decryptEnv(await readFile(join(root, secretName(name))), oldPassword);
    values.push({ name, value });
  }

  const items = [];
  for (const { name, value } of values) {
    const secret = await api.encryptEnv(value, password);
    const verified = (await api.decryptEnv(secret, password)).equals(value);
    if (!verified) throw new AutoError("Encryption verification failed.", 1);
    items.push({ name, value, secret });
  }

  const codes = [...api.generateRecoveryCodes()];
  const outputs = [];
  for (const item of items) {
    outputs.push({
      path: join(root, secretName(item.name)),
      data: await api.attachRecoverySlots(item.secret, password, codes),
    });
  }
  outputs.push({ path: join(root, RECOVERY_FILE), data: buildRecoveryFile(codes) });

  await ensureIgnoreLines(root);
  await writeFilesAtomically(outputs);

  const lines = [];
  for (const item of items) {
    const name = secretName(item.name);
    try {
      const text = await readFile(join(root, name), "utf8");
      const size = (await stat(join(root, name))).size;
      const parsed = api.parseEncryptedEnv(text);
      const decrypted = (await api.decryptEnv(text, password)).equals(item.value);
      if (parsed.version !== 2 || countRecoverySlots(text) !== 3 || !decrypted) {
        throw new Error("verification mismatch");
      }
      lines.push(`Rotated ${name} (v2, 3 recovery slots, ${size} bytes)\n`);
    } catch {
      throw new AutoError(`Verification failed for ${name}.`, 1);
    }
  }
  try {
    await readRecoveryFile(root);
  } catch {
    throw new AutoError(`Verification failed for ${RECOVERY_FILE}.`, 1);
  }
  if (!(await hasIgnoreLines(root))) throw new AutoError("Verification failed for .gitignore.", 1);
  for (const line of lines) stdout.write(line);
  stdout.write(
    `Recovery codes saved to ${RECOVERY_FILE} (back it up; do not commit; do not read it in chat).\n`,
  );
}

const WINDOWS_PROMPT_SCRIPT = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$form = New-Object System.Windows.Forms.Form
$form.Text = 'env-secret password'
$form.ClientSize = New-Object System.Drawing.Size(380, 110)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $false
$label = New-Object System.Windows.Forms.Label
$label.Text = '${PROMPT_LABEL}'
$label.AutoSize = $true
$label.Location = New-Object System.Drawing.Point(12, 15)
$form.Controls.Add($label)
$box = New-Object System.Windows.Forms.TextBox
$box.UseSystemPasswordChar = $true
$box.Location = New-Object System.Drawing.Point(12, 42)
$box.Width = 356
$form.Controls.Add($box)
$ok = New-Object System.Windows.Forms.Button
$ok.Text = 'OK'
$ok.DialogResult = [System.Windows.Forms.DialogResult]::OK
$ok.Location = New-Object System.Drawing.Point(212, 76)
$form.Controls.Add($ok)
$cancel = New-Object System.Windows.Forms.Button
$cancel.Text = 'Cancel'
$cancel.DialogResult = [System.Windows.Forms.DialogResult]::Cancel
$cancel.Location = New-Object System.Drawing.Point(295, 76)
$form.Controls.Add($cancel)
$form.AcceptButton = $ok
$form.CancelButton = $cancel
$form.Add_Shown({ $box.Focus() })
if ($form.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
  [Console]::Out.Write($box.Text)
} else {
  exit 2
}
`.trim();

function promptForPassword(label = PROMPT_LABEL) {
  let candidates;
  if (process.platform === "win32") {
    candidates = [
      {
        command: "powershell.exe",
        args: [
          "-NoLogo",
          "-NoProfile",
          "-STA",
          "-WindowStyle",
          "Hidden",
          "-Command",
          WINDOWS_PROMPT_SCRIPT.replace(PROMPT_LABEL, label),
        ],
      },
    ];
  } else if (process.platform === "darwin") {
    candidates = [
      {
        command: "osascript",
        args: [
          "-e",
          `text returned of (display dialog "${label}" default answer "" with hidden answer buttons {"Cancel", "OK"} default button "OK" with title "env-secret")`,
        ],
      },
    ];
  } else {
    candidates = [
      { command: "zenity", args: ["--password", "--title", label] },
      { command: "kdialog", args: ["--password", label, "--title", "env-secret"] },
    ];
  }
  for (const { command, args } of candidates) {
    // Do not pass windowsHide here: on Windows it hides the WinForms dialog too.
    const result = spawnSync(command, args, {
      encoding: "utf8",
      timeout: 5 * 60 * 1000,
    });
    if (result.error?.code === "ENOENT") continue;
    if (result.error || result.status !== 0) {
      throw new AutoError("Password prompt cancelled or unavailable.", 2);
    }
    return (result.stdout ?? "").replace(/\r?\n$/, "");
  }
  throw new AutoError(
    "Password prompt unavailable. Set ENV_SECRET_PASSWORD or run the interactive CLI in a terminal.",
    2,
  );
}

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    if (!Number.isInteger(nodeMajor) || nodeMajor < 20) {
      throw new AutoError("Node.js 20 or newer is required.", 1);
    }
    let password = process.env.ENV_SECRET_PASSWORD;
    if (typeof password !== "string" || password.length === 0) {
      if (!args.prompt) {
        throw new AutoError(
          "Missing ENV_SECRET_PASSWORD. Set it in your environment before running.",
          2,
        );
      }
      password = promptForPassword();
      if (password.length === 0) {
        throw new AutoError("Password must not be empty.", 2);
      }
      // A new password (lock, recover) is typed twice so a typo cannot lock
      // the user out. unlock only needs one entry: a typo fails safely.
      if (args.command !== "unlock") {
        const again = promptForPassword(CONFIRM_LABEL);
        if (again !== password) throw new AutoError("Passwords do not match.", 2);
      }
    }
    const start = cwd();
    const root = await findProjectRoot(start);
    if (root !== start) stdout.write(`Project root: ${root}\n`);
    const api = await loadEnvSecret(root);
    if (args.command === "lock") await lockFiles(root, api, password, args.overwrite);
    if (args.command === "unlock") await unlockFiles(root, api, password, args.overwrite);
    if (args.command === "recover") await recoverFiles(root, api, password, args.overwrite);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`Error: ${message}\n`);
    process.exitCode = error instanceof AutoError ? error.exitCode : 1;
  }
}

await main();
