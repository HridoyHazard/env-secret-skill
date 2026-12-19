#!/usr/bin/env node
// Read-only preflight for the env-encryption skill.
// Reads file metadata, .gitignore lines, and ENVHIDE header/slot keys only.
// It never prints or returns the contents of .env or .secret files.
import { readFile, readdir, stat } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { cwd, stdin } from "node:process";
import { ENV_FILES } from "./common.mjs";

const SECRET_FILES = ENV_FILES.map((name) => `${name}.secret`);
const KNOWN = new Set([...ENV_FILES, ...SECRET_FILES]);
const TEMPLATE = /\.(example|sample|template|dist)$/i;
const PM_LOCKS = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lockb", "bun"],
  ["bun.lock", "bun"],
  ["package-lock.json", "npm"],
];

const dir = cwd();

async function statOrNull(path) {
  try {
    const info = await stat(path);
    return info.isFile() ? info : null;
  } catch {
    return null;
  }
}

function git(args, input) {
  try {
    return execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      input,
      stdio: ["pipe", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

const isRepo = git(["rev-parse", "--is-inside-work-tree"]) === "true";

// One batched query for ignore state and one for tracking state, instead of
// two subprocesses per file. check-ignore needs -z paths through --stdin;
// it exits 1 when nothing is ignored, which git() reports as null. ls-files
// simply lists the tracked subset.
const PROBE_NAMES = [...ENV_FILES, ...SECRET_FILES];
const ignoredSet = new Set();
const trackedSet = new Set();
if (isRepo) {
  const ignoredOut = git(["check-ignore", "-z", "--stdin"], `${PROBE_NAMES.join("\0")}\0`);
  if (ignoredOut !== null) {
    for (const name of ignoredOut.split("\0")) if (name) ignoredSet.add(name);
  }
  const trackedOut = git(["ls-files", "-z", "--", ...PROBE_NAMES]);
  if (trackedOut !== null) {
    for (const name of trackedOut.split("\0")) if (name) trackedSet.add(name);
  }
}
const isIgnored = (name) => ignoredSet.has(name);
const isTracked = (name) => trackedSet.has(name);

async function plainMeta(path) {
  const info = await statOrNull(path);
  if (!info) return { exists: false };
  return { exists: true, bytes: info.size, mtime: info.mtime.toISOString() };
}

async function secretMeta(path) {
  const info = await statOrNull(path);
  if (!info) return { exists: false };
  let format = "unrecognized";
  let recoverySlots = 0;
  try {
    // Ciphertext only. A mislabeled plaintext file is parsed for a header and
    // then discarded; nothing read here is ever emitted.
    const text = await readFile(path, "utf8");
    const header = text.split(/\r?\n/, 1)[0];
    if (/^ENVHIDE:v[12]$/.test(header)) {
      format = header.slice(-2);
      recoverySlots = (text.match(/^slot\d+Data=/gm) ?? []).length;
    }
  } catch {
    format = "unreadable";
  }
  return { exists: true, bytes: info.size, mtime: info.mtime.toISOString(), format, recoverySlots };
}

let gitignoreLines = [];
let gitignoreExists = false;
try {
  gitignoreLines = (await readFile(join(dir, ".gitignore"), "utf8"))
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  gitignoreExists = true;
} catch {
  // no .gitignore
}

const hasExactIgnore = (name) => gitignoreLines.includes(name);

let pkg = {};
try {
  pkg = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
} catch {
  // no package.json
}

const declaredInPackageJson = Boolean(
  pkg.dependencies?.["env-secret"] ?? pkg.devDependencies?.["env-secret"],
);

let installedVersion = null;
try {
  installedVersion = JSON.parse(
    await readFile(join(dir, "node_modules", "env-secret", "package.json"), "utf8"),
  ).version;
} catch {
  // not installed locally
}

// An explicit `packageManager` field (Corepack) is authoritative; otherwise
// fall back to the lockfile that is present, then to npm.
let packageManager = null;
if (typeof pkg.packageManager === "string" && pkg.packageManager.length > 0) {
  const declared = pkg.packageManager.split("@")[0];
  if (declared.length > 0) packageManager = declared;
}
if (packageManager === null) {
  for (const [lock, pm] of PM_LOCKS) {
    if (await statOrNull(join(dir, lock))) {
      packageManager = pm;
      break;
    }
  }
}
if (packageManager === null) packageManager = "npm";

const files = [];
for (const name of ENV_FILES) {
  files.push({
    name,
    secret: `${name}.secret`,
    plain: await plainMeta(join(dir, name)),
    encrypted: await secretMeta(join(dir, `${name}.secret`)),
    ignored: isIgnored(name),
    tracked: isTracked(name),
    secretIgnored: isIgnored(`${name}.secret`),
    secretTracked: isTracked(`${name}.secret`),
  });
}

const unsupported = [];
try {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^\.env(\.|$)/.test(entry.name) || KNOWN.has(entry.name)) continue;
    const info = await statOrNull(join(dir, entry.name));
    if (!info) continue;
    const isSecret = entry.name.endsWith(".secret");
    unsupported.push({
      name: entry.name,
      bytes: info.size,
      kind: isSecret ? "secret" : "plaintext",
      likelySecret: !isSecret && !TEMPLATE.test(entry.name) && info.size > 0,
    });
  }
} catch {
  // unreadable directory
}

const nodeMajor = Number(process.versions.node.split(".")[0]);
const warnings = [];

if (nodeMajor < 20) warnings.push("Node.js 20 or later is required by env-secret.");
if (!installedVersion) warnings.push("env-secret is not installed in this project.");
if (!isRepo) warnings.push("Not a Git repository; encrypted files cannot be version-controlled here.");
for (const file of files) {
  if (file.plain.exists && file.tracked) {
    warnings.push(`${file.name} is tracked by Git. Remove it from the index and rotate its secrets.`);
  }
  if (file.encrypted.exists && file.secretIgnored) {
    warnings.push(`${file.secret} is ignored by .gitignore and cannot be committed without -f.`);
  }
  if (file.plain.exists && !file.ignored) {
    warnings.push(`${file.name} is not ignored by Git.`);
  }
  if (file.encrypted.exists && file.encrypted.format === "unrecognized") {
    warnings.push(`${file.secret} does not look like an ENVHIDE file.`);
  }
}
if (unsupported.some((item) => item.likelySecret)) {
  warnings.push("Plaintext .env variants exist that env-secret cannot encrypt.");
}
const checkWouldPass =
  files.some((file) => file.encrypted.exists) &&
  files.filter((file) => file.encrypted.exists).every((file) => file.encrypted.format !== "unrecognized") &&
  files.every((file) => file.ignored);
if (!checkWouldPass) warnings.push("env-secret check would fail with the current state.");

// Presence only. The value is never read into the report.
const passwordEnvSet =
  typeof process.env.ENV_SECRET_PASSWORD === "string" &&
  process.env.ENV_SECRET_PASSWORD.length > 0;

const report = {
  cwd: dir,
  node: process.versions.node,
  nodeOk: nodeMajor >= 20,
  packageManager,
  passwordEnvSet,
  envSecret: {
    declaredInPackageJson,
    installed: Boolean(installedVersion),
    version: installedVersion,
  },
  git: { isRepo },
  files,
  unsupported,
  gitignore: {
    exists: gitignoreExists,
    hasEnv: hasExactIgnore(".env"),
    hasEnvLocal: hasExactIgnore(".env.local"),
    secretsIgnored: files.some((file) => file.secretIgnored),
  },
  agentTty: Boolean(stdin.isTTY),
  checkWouldPass,
  warnings,
};

process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
