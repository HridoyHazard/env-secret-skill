#!/usr/bin/env node
// Automated lock helper for the env-encryption skill.
// Drives the project-local env-secret API instead of its interactive CLI.
// Never prints file contents, the password, or recovery-code values.
import { randomBytes } from "node:crypto";
import { open, access, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { cwd, stderr, stdout } from "node:process";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const ENV_FILES = [".env", ".env.local"];
const RECOVERY_FILE = ".env-secret-recovery.json";
const IGNORE_LINES = [".env", ".env.local", RECOVERY_FILE];
const USAGE = "Usage: node auto.mjs <lock|unlock|recover> [--overwrite]";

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
  const [command, flag] = argv;
  if (command !== "lock" && command !== "unlock") throw new AutoError(USAGE, 2);
  if (argv.length === 1) return { command, overwrite: false };
  if (argv.length === 2 && flag === "--overwrite") return { command, overwrite: true };
  throw new AutoError(USAGE, 2);
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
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
    data: `${JSON.stringify({ version: 1, createdAt: new Date().toISOString(), codes }, null, 2)}\n`,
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

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    if (!Number.isInteger(nodeMajor) || nodeMajor < 20) {
      throw new AutoError("Node.js 20 or newer is required.", 1);
    }
    const password = process.env.ENV_SECRET_PASSWORD;
    if (typeof password !== "string" || password.length === 0) {
      throw new AutoError(
        "Missing ENV_SECRET_PASSWORD. Set it in your environment before running.",
        2,
      );
    }
    const root = cwd();
    const api = await loadEnvSecret(root);
    if (args.command === "lock") await lockFiles(root, api, password, args.overwrite);
    if (args.command === "unlock") await unlockFiles(root, api, password, args.overwrite);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`Error: ${message}\n`);
    process.exitCode = error instanceof AutoError ? error.exitCode : 1;
  }
}

await main();
