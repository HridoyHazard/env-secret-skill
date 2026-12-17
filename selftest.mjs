#!/usr/bin/env node
// Self-check for inspect.mjs. Uses throwaway files and fake values only.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SENTINEL = "FAKE_SENTINEL_VALUE_DO_NOT_LEAK";
const PASSWORD_SENTINEL = "FAKE_ENV_SECRET_PASSWORD_SENTINEL_XYZ";
const inspectPath = join(dirname(fileURLToPath(import.meta.url)), "inspect.mjs");
const dir = await mkdtemp(join(tmpdir(), "env-encryption-selftest-"));

try {
  await writeFile(join(dir, ".env"), `API_KEY=${SENTINEL}\n`);
  await writeFile(join(dir, ".env.local"), `DEBUG=${SENTINEL}\n`);
  await writeFile(join(dir, ".env.production"), `TOKEN=${SENTINEL}\n`);
  await writeFile(join(dir, ".env.example"), "API_KEY=\n");
  await writeFile(join(dir, ".gitignore"), "node_modules\n.env\n.env.local\n");
  await writeFile(
    join(dir, ".env.secret"),
    "ENVHIDE:v2\nkdf=argon2id\nslot1Data=aa\nslot2Data=bb\nslot3Data=cc\n",
  );
  await writeFile(join(dir, "package.json"), JSON.stringify({ name: "selftest" }));

  const git = spawnSync("git", ["init", "-q"], { cwd: dir });
  assert.equal(git.status, 0, "git init failed; selftest needs Git");

  const withoutEnv = spawnSync(process.execPath, [inspectPath], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, ENV_SECRET_PASSWORD: "" },
  });
  assert.equal(withoutEnv.status, 0, withoutEnv.stderr);
  assert.ok(!withoutEnv.stdout.includes(SENTINEL), "inspect leaked plaintext into stdout");

  const withEnv = spawnSync(process.execPath, [inspectPath], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, ENV_SECRET_PASSWORD: PASSWORD_SENTINEL },
  });
  assert.equal(withEnv.status, 0, withEnv.stderr);
  assert.equal(JSON.parse(withEnv.stdout).passwordEnvSet, true);
  assert.ok(!withEnv.stdout.includes(PASSWORD_SENTINEL), "inspect leaked password env value");

  const report = JSON.parse(withoutEnv.stdout);
  assert.equal(report.passwordEnvSet, false);
  const env = report.files.find((file) => file.name === ".env");
  assert.equal(env.plain.exists, true);
  assert.equal(env.encrypted.format, "v2");
  assert.equal(env.encrypted.recoverySlots, 3);
  assert.equal(env.ignored, true, "exact .gitignore line must be detected as ignored");
  assert.equal(env.tracked, false);
  assert.equal(env.secretIgnored, false);

  const variants = report.unsupported.map((item) => item.name);
  assert.ok(variants.includes(".env.production"));
  assert.ok(variants.includes(".env.example"));
  assert.equal(report.unsupported.find((item) => item.name === ".env.example").likelySecret, false);
  assert.equal(report.unsupported.find((item) => item.name === ".env.production").likelySecret, true);

  assert.equal(report.gitignore.hasEnv, true);
  assert.equal(report.envSecret.installed, false);
  assert.equal(report.checkWouldPass, true);
  assert.ok(report.warnings.length > 0);

  process.stdout.write("PASS inspect: no plaintext leak, metadata, variants, gitignore, readiness\n");
} finally {
  await rm(dir, { recursive: true, force: true });
}
