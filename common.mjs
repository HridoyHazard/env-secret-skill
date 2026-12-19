#!/usr/bin/env node
// Shared constants and filesystem helpers for the env-encryption skill scripts.
// Keep this file beside SKILL.md; auto.mjs, git.mjs, and inspect.mjs import it.
// It never reads or prints env file contents, passwords, or recovery codes.
import { randomBytes } from "node:crypto";
import { access, open, readFile, rename, stat, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

export const ENV_FILES = [".env", ".env.local"];
export const SECRET_FILE_NAMES = ENV_FILES.map((name) => `${name}.secret`);
export const RECOVERY_FILE = ".env-secret-recovery.json";
export const IGNORE_LINES = [".env", ".env.local", RECOVERY_FILE];

export async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

// Atomically replace a file: temp file in the same directory (mode kept from
// the target when it exists), fsync, rename. Never leaves a partial file.
export async function writeAtomicText(path, data, mode = 0o644) {
  const temp = join(dirname(path), `.${randomBytes(12).toString("hex")}.env-secret.tmp`);
  try {
    const handle = await open(temp, "wx", mode);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, path);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

// Ensure .gitignore contains the wanted exact lines, appending only the
// missing ones. The update is an atomic replace that preserves all existing
// content and the file's mode, so an interrupted write can never drop the
// ignore lines that keep plaintext out of Git. Returns the missing lines
// (applied unless apply is false, which makes this a read-only check).
export async function ensureIgnoreLines(root, wanted = IGNORE_LINES, { apply = true } = {}) {
  const path = join(root, ".gitignore");
  let content = null;
  let mode = 0o644;
  try {
    content = await readFile(path, "utf8");
    mode = (await stat(path)).mode & 0o777;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const present = new Set((content ?? "").split(/\r?\n/).map((line) => line.trim()));
  const missing = wanted.filter((line) => !present.has(line));
  if (missing.length === 0 || !apply) return missing;
  const prefix = content !== null && content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  const body = content === null ? `${missing.join("\n")}\n` : `${content}${prefix}${missing.join("\n")}\n`;
  await writeAtomicText(path, body, mode);
  return missing;
}
