#!/usr/bin/env node
// End-to-end self-check for auto.mjs against the real env-secret package.
// Uses fake values only. Never prints fixture contents, passwords, or codes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, stat, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PASSWORD = "FAKE_AUTO_PASSWORD_ONE_123";
const WRONG_PASSWORD = "FAKE_AUTO_WRONG_PASSWORD_000";
const NEW_PASSWORD = "FAKE_AUTO_PASSWORD_TWO_456";
const ENV_TEXT = "FAKE_AUTO_ENV_SENTINEL_ALPHA_123\n";
const LOCAL_TEXT = "FAKE_AUTO_LOCAL_SENTINEL_BETA_456\n";
const PROD_TEXT = "FAKE_AUTO_PROD_SENTINEL_GAMMA_789\n";
const RECOVERY_FILE = ".env-secret-recovery.json";
const projectDir = await mkdtemp(join(tmpdir(), "env-encryption-auto-selftest-"));
const emptyDir = await mkdtemp(join(tmpdir(), "env-encryption-auto-missing-"));
const autoPath = join(dirname(fileURLToPath(import.meta.url)), "auto.mjs");

function runAutoAt(cwd, args, password) {
  const env = { ...process.env };
  delete env.ENV_SECRET_PASSWORD;
  if (password !== undefined) env.ENV_SECRET_PASSWORD = password;
  return spawnSync(process.execPath, [autoPath, ...args], { cwd, env, encoding: "utf8" });
}
const runAuto = (args, password) => runAutoAt(projectDir, args, password);

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function assertNoLeak(result, codes = []) {
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const forbidden = [
    ["env plaintext", ENV_TEXT.trim()],
    ["local plaintext", LOCAL_TEXT.trim()],
    ["production plaintext", PROD_TEXT.trim()],
    ["test password", PASSWORD],
    ["wrong-password fixture", WRONG_PASSWORD],
    ["new-password fixture", NEW_PASSWORD],
    ...codes.map((code, index) => [`recovery code ${index + 1}`, code]),
  ];
  for (const [label, value] of forbidden) {
    assert.ok(!output.includes(value), `output leaked ${label}`);
  }
}

async function snap(path) {
  const [data, info] = await Promise.all([readFile(path), stat(path)]);
  return { hash: createHash("sha256").update(data).digest("hex"), mtimeMs: info.mtimeMs };
}

function assertSameSnap(before, after, label) {
  assert.equal(after.hash, before.hash, `${label} content changed`);
  assert.equal(after.mtimeMs, before.mtimeMs, `${label} mtime changed`);
}

function countSlots(text) {
  return (text.match(/^slot[1-3]Data=/gm) ?? []).length;
}

async function readRecoveryCodes() {
  const text = await readFile(join(projectDir, RECOVERY_FILE), "utf8");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    assert.fail("recovery file is not valid JSON");
  }
  assert.equal(data.version, 1, "recovery file version must be 1");
  assert.ok(Number.isFinite(Date.parse(data.createdAt)), "recovery file createdAt is not a timestamp");
  assert.ok(Array.isArray(data.codes), "recovery file codes must be an array");
  assert.equal(data.codes.length, 3, "recovery file must contain exactly 3 codes");
  assert.ok(new Set(data.codes).size === 3, "recovery codes must be unique");
  for (const code of data.codes) {
    assert.ok(typeof code === "string" && /^envsecret-[A-Za-z0-9_-]+$/.test(code), "recovery code format is invalid");
  }
  const forbidden = [
    ["env plaintext", ENV_TEXT.trim()],
    ["local plaintext", LOCAL_TEXT.trim()],
    ["production plaintext", PROD_TEXT.trim()],
    ["test password", PASSWORD],
    ["wrong-password fixture", WRONG_PASSWORD],
    ["new-password fixture", NEW_PASSWORD],
  ];
  for (const [label, value] of forbidden) {
    assert.ok(!text.includes(value), `recovery file contains ${label}`);
  }
  return data.codes;
}

async function assertLockedSecret(path) {
  const text = await readFile(path, "utf8");
  assert.ok(text.startsWith("ENVHIDE:v2\n"), "secret file must start with the ENVHIDE:v2 header");
  assert.equal(countSlots(text), 3, "secret file must contain 3 recovery slots");
  const info = await stat(path);
  assert.ok(info.size > 0, "secret file must not be empty");
}

try {
  await writeFile(
    join(projectDir, "package.json"),
    JSON.stringify({ name: "auto-selftest", private: true }),
  );
  const install = spawnSync(
    "npm",
    ["install", "--save-dev", "env-secret@1.0.1", "--no-audit", "--no-fund"],
    { cwd: projectDir, encoding: "utf8", shell: process.platform === "win32" },
  );
  assert.equal(install.status, 0, "env-secret install failed");

  await writeFile(join(projectDir, ".env"), ENV_TEXT);
  await writeFile(join(projectDir, ".env.local"), LOCAL_TEXT);
  await writeFile(join(projectDir, ".env.production"), PROD_TEXT);
  await writeFile(join(projectDir, ".gitignore"), "node_modules\n# keep-me");

  // 1. Missing and empty password env var.
  for (const [label, password] of [["missing", undefined], ["empty", ""]]) {
    const result = runAuto(["lock"], password);
    assert.equal(result.status, 2, `${label} password must exit 2`);
    assert.match(result.stderr, /ENV_SECRET_PASSWORD/, `${label} password must name the variable`);
    assertNoLeak(result);
    assert.ok(!(await exists(join(projectDir, ".env.secret"))), `${label} password must not write a secret`);
    assert.ok(!(await exists(join(projectDir, RECOVERY_FILE))), `${label} password must not write a recovery file`);
  }

  // 1b. Bad arguments reject and document --prompt in usage.
  const badArgs = runAuto(["lock", "--bogus"], PASSWORD);
  assert.equal(badArgs.status, 2, "unknown flag must exit 2");
  assert.ok(/--prompt/.test(badArgs.stderr), "usage must document --prompt");
  assertNoLeak(badArgs);
  assert.ok(!(await exists(join(projectDir, ".env.secret"))), "bad arguments must not write a secret");

  // 2. Project without env-secret installed.
  await writeFile(join(emptyDir, ".env"), ENV_TEXT);
  const emptyEnvBefore = await snap(join(emptyDir, ".env"));
  const missingPkg = runAutoAt(emptyDir, ["lock"], PASSWORD);
  assert.equal(missingPkg.status, 1, "lock without env-secret must exit 1");
  assert.match(missingPkg.stderr, /env-secret is not installed/);
  assertNoLeak(missingPkg);
  assertSameSnap(emptyEnvBefore, await snap(join(emptyDir, ".env")), ".env in project without env-secret");
  assert.ok(!(await exists(join(emptyDir, ".env.secret"))), "missing package must not write a secret");
  assert.ok(!(await exists(join(emptyDir, RECOVERY_FILE))), "missing package must not write a recovery file");

  // 3. Existing recovery file blocks lock without --overwrite.
  const placeholderRecovery = '{"version":1,"codes":["FAKE_PLACEHOLDER"]}\n';
  await writeFile(join(projectDir, RECOVERY_FILE), placeholderRecovery);
  const blocked = runAuto(["lock"], PASSWORD);
  assert.equal(blocked.status, 1, "existing recovery file must block lock");
  assert.match(blocked.stderr, /--overwrite/);
  assertNoLeak(blocked);
  assert.ok(
    (await readFile(join(projectDir, RECOVERY_FILE), "utf8")) === placeholderRecovery,
    "blocked lock must not change the recovery file",
  );
  assert.ok(!(await exists(join(projectDir, ".env.secret"))), "blocked lock must not write a secret");
  await rm(join(projectDir, RECOVERY_FILE));

  // 4. Successful lock.
  const plainBefore = {
    ".env": await snap(join(projectDir, ".env")),
    ".env.local": await snap(join(projectDir, ".env.local")),
    ".env.production": await snap(join(projectDir, ".env.production")),
  };
  const locked = runAuto(["lock"], PASSWORD);
  assert.equal(locked.status, 0, "lock must exit 0");
  assert.ok(locked.stdout.includes(".env -> .env.secret"), "stdout must report .env -> .env.secret");
  assert.ok(locked.stdout.includes(".env.local -> .env.local.secret"), "stdout must report .env.local -> .env.local.secret");
  assert.ok(locked.stdout.includes(RECOVERY_FILE), "stdout must report the recovery file");
  const codes1 = await readRecoveryCodes();
  assertNoLeak(locked, codes1);
  await assertLockedSecret(join(projectDir, ".env.secret"));
  await assertLockedSecret(join(projectDir, ".env.local.secret"));
  assert.ok(!(await exists(join(projectDir, ".env.production.secret"))), "unsupported variants must stay untouched");
  assertSameSnap(plainBefore[".env"], await snap(join(projectDir, ".env")), ".env");
  assertSameSnap(plainBefore[".env.local"], await snap(join(projectDir, ".env.local")), ".env.local");
  assertSameSnap(plainBefore[".env.production"], await snap(join(projectDir, ".env.production")), ".env.production");
  assert.ok(!locked.stdout.includes(".env.production"), "unsupported variants must not be reported as encrypted");

  const gitignore = await readFile(join(projectDir, ".gitignore"), "utf8");
  assert.ok(gitignore.startsWith("node_modules\n# keep-me\n"), ".gitignore must preserve existing content");
  const ignoreLines = gitignore.split(/\r?\n/).map((line) => line.trim());
  for (const line of [".env", ".env.local", RECOVERY_FILE]) {
    assert.ok(ignoreLines.includes(line), `.gitignore must contain an exact ${line} line`);
  }

  if (process.platform !== "win32") {
    for (const name of [".env.secret", ".env.local.secret", RECOVERY_FILE]) {
      const info = await stat(join(projectDir, name));
      assert.equal(info.mode & 0o777, 0o600, `${name} must be written with mode 0600`);
    }
  }

  // 5. Second lock without approval.
  const secretBefore = {
    ".env.secret": await snap(join(projectDir, ".env.secret")),
    ".env.local.secret": await snap(join(projectDir, ".env.local.secret")),
    [RECOVERY_FILE]: await snap(join(projectDir, RECOVERY_FILE)),
  };
  const relock = runAuto(["lock"], PASSWORD);
  assert.equal(relock.status, 1, "second lock without --overwrite must exit 1");
  assert.match(relock.stderr, /--overwrite/);
  assertNoLeak(relock, codes1);
  for (const name of [".env.secret", ".env.local.secret", RECOVERY_FILE]) {
    assertSameSnap(secretBefore[name], await snap(join(projectDir, name)), `${name} after blocked re-lock`);
  }

  // 6. Re-lock with --overwrite rotates codes and files; --prompt accepts env password without a dialog.
  const relockOverwrite = runAuto(["lock", "--overwrite", "--prompt"], PASSWORD);
  assert.equal(relockOverwrite.status, 0, "re-lock with --overwrite --prompt and env password must exit 0");
  const codes2 = await readRecoveryCodes();
  assert.ok(codes2.every((code) => !codes1.includes(code)), "re-lock must rotate all recovery codes");
  assertNoLeak(relockOverwrite, [...codes1, ...codes2]);
  for (const name of [".env.secret", ".env.local.secret", RECOVERY_FILE]) {
    assert.ok((await snap(join(projectDir, name))).hash !== secretBefore[name].hash, `${name} hash must change after --overwrite`);
  }
  assertSameSnap(plainBefore[".env"], await snap(join(projectDir, ".env")), ".env after --overwrite");
  assertSameSnap(plainBefore[".env.local"], await snap(join(projectDir, ".env.local")), ".env.local after --overwrite");
  assertSameSnap(plainBefore[".env.production"], await snap(join(projectDir, ".env.production")), ".env.production after --overwrite");

  // 7. Unlock with a wrong password writes nothing.
  const secretSnapshots = {
    ".env.secret": await snap(join(projectDir, ".env.secret")),
    ".env.local.secret": await snap(join(projectDir, ".env.local.secret")),
    [RECOVERY_FILE]: await snap(join(projectDir, RECOVERY_FILE)),
  };
  await rm(join(projectDir, ".env"));
  await rm(join(projectDir, ".env.local"));
  const wrongUnlock = runAuto(["unlock"], WRONG_PASSWORD);
  assert.equal(wrongUnlock.status, 1, "unlock with a wrong password must exit 1");
  assert.ok(
    /Invalid password or corrupted secret file\./.test(wrongUnlock.stderr),
    "wrong password must report the package decryption message",
  );
  assertNoLeak(wrongUnlock, codes2);
  assert.ok(!(await exists(join(projectDir, ".env"))), "wrong password must not create .env");
  assert.ok(!(await exists(join(projectDir, ".env.local"))), "wrong password must not create .env.local");
  for (const name of [".env.secret", ".env.local.secret", RECOVERY_FILE]) {
    assertSameSnap(secretSnapshots[name], await snap(join(projectDir, name)), `${name} after wrong-password unlock`);
  }

  const unlocked = runAuto(["unlock"], PASSWORD);
  assert.equal(unlocked.status, 0, "unlock must exit 0");
  assert.ok(
    (await readFile(join(projectDir, ".env"))).equals(Buffer.from(ENV_TEXT)),
    ".env must be restored exactly",
  );
  assert.ok(
    (await readFile(join(projectDir, ".env.local"))).equals(Buffer.from(LOCAL_TEXT)),
    ".env.local must be restored exactly",
  );
  assert.ok(unlocked.stdout.includes("Restored .env "), "stdout must report .env restored");
  assert.ok(unlocked.stdout.includes("Restored .env.local "), "stdout must report .env.local restored");
  assertNoLeak(unlocked, codes2);
  for (const name of [".env.secret", ".env.local.secret", RECOVERY_FILE]) {
    assertSameSnap(secretSnapshots[name], await snap(join(projectDir, name)), `${name} after unlock`);
  }

  // 8. Unlock refuses to overwrite existing plaintext without --overwrite.
  const conflictText = "FAKE_CONFLICT_SENTINEL\n";
  await writeFile(join(projectDir, ".env"), conflictText);
  const conflictUnlock = runAuto(["unlock"], PASSWORD);
  assert.equal(conflictUnlock.status, 1, "unlock over existing plaintext must exit 1");
  assert.ok(/--overwrite/.test(conflictUnlock.stderr), "conflict must mention --overwrite");
  assert.ok(
    !`${conflictUnlock.stdout}${conflictUnlock.stderr}`.includes("FAKE_CONFLICT_SENTINEL"),
    "output leaked the conflict sentinel",
  );
  assertNoLeak(conflictUnlock, codes2);
  assert.ok(
    (await readFile(join(projectDir, ".env"))).equals(Buffer.from(conflictText)),
    "conflict must not change .env",
  );
  for (const name of [".env.secret", ".env.local.secret"]) {
    assertSameSnap(secretSnapshots[name], await snap(join(projectDir, name)), `${name} after conflict`);
  }

  const overwriteUnlock = runAuto(["unlock", "--overwrite"], PASSWORD);
  assert.equal(overwriteUnlock.status, 0, "unlock --overwrite must exit 0");
  assert.ok(
    (await readFile(join(projectDir, ".env"))).equals(Buffer.from(ENV_TEXT)),
    ".env must be restored exactly after --overwrite",
  );
  assert.ok(
    (await readFile(join(projectDir, ".env.local"))).equals(Buffer.from(LOCAL_TEXT)),
    ".env.local must be restored exactly after --overwrite",
  );
  assertNoLeak(overwriteUnlock, codes2);
  for (const name of [".env.secret", ".env.local.secret"]) {
    assertSameSnap(secretSnapshots[name], await snap(join(projectDir, name)), `${name} after overwrite unlock`);
  }

  // 9. Corrupt second secret fails before writing anything.
  const localSecretBytes = await readFile(join(projectDir, ".env.local.secret"));
  await rm(join(projectDir, ".env"));
  await rm(join(projectDir, ".env.local"));
  await writeFile(join(projectDir, ".env.local.secret"), "NOT_AN_ENVHIDE_FILE\n");
  const envSecretSnapshot = await snap(join(projectDir, ".env.secret"));
  const corruptUnlock = runAuto(["unlock", "--overwrite"], PASSWORD);
  assert.equal(corruptUnlock.status, 1, "corrupt .env.local.secret must exit 1");
  assert.ok(
    /Invalid password or corrupted secret file\./.test(corruptUnlock.stderr),
    "corrupt secret must report the package decryption message",
  );
  assertNoLeak(corruptUnlock, codes2);
  assert.ok(!(await exists(join(projectDir, ".env"))), "corrupt secret must not create .env");
  assert.ok(!(await exists(join(projectDir, ".env.local"))), "corrupt secret must not create .env.local");
  assertSameSnap(envSecretSnapshot, await snap(join(projectDir, ".env.secret")), ".env.secret after corrupt unlock");

  await writeFile(join(projectDir, ".env.local.secret"), localSecretBytes);
  const recovered = runAuto(["unlock"], PASSWORD);
  assert.equal(recovered.status, 0, "unlock after restoring the secret must exit 0");
  assert.ok(
    (await readFile(join(projectDir, ".env"))).equals(Buffer.from(ENV_TEXT)),
    ".env must be restored exactly after recovery",
  );
  assert.ok(
    (await readFile(join(projectDir, ".env.local"))).equals(Buffer.from(LOCAL_TEXT)),
    ".env.local must be restored exactly after recovery",
  );
  assertNoLeak(recovered, codes2);
  assertSameSnap(plainBefore[".env.production"], await snap(join(projectDir, ".env.production")), ".env.production after unlock");

  // 10. Recover without --overwrite fails before touching files.
  const recoverGateBefore = {
    ".env.secret": await snap(join(projectDir, ".env.secret")),
    ".env.local.secret": await snap(join(projectDir, ".env.local.secret")),
    [RECOVERY_FILE]: await snap(join(projectDir, RECOVERY_FILE)),
  };
  const recoverGate = runAuto(["recover"], NEW_PASSWORD);
  assert.equal(recoverGate.status, 1, "recover without --overwrite must exit 1");
  assert.ok(/--overwrite/.test(recoverGate.stderr), "recover gate must mention --overwrite");
  assertNoLeak(recoverGate, codes2);
  for (const name of [".env.secret", ".env.local.secret", RECOVERY_FILE]) {
    assertSameSnap(recoverGateBefore[name], await snap(join(projectDir, name)), `${name} after recover gate`);
  }

  // 11. Recover with a missing recovery file fails and leaves files untouched.
  const recoveryText = await readFile(join(projectDir, RECOVERY_FILE), "utf8");
  await unlink(join(projectDir, RECOVERY_FILE));
  const missingRecovery = runAuto(["recover", "--overwrite"], NEW_PASSWORD);
  assert.equal(missingRecovery.status, 1, "recover without recovery file must exit 1");
  assert.ok(
    /\.env-secret-recovery\.json/.test(missingRecovery.stderr),
    "missing recovery file must name the recovery file",
  );
  assertNoLeak(missingRecovery, codes2);
  for (const name of [".env.secret", ".env.local.secret"]) {
    assertSameSnap(recoverGateBefore[name], await snap(join(projectDir, name)), `${name} after missing recovery file`);
  }
  assert.ok(!(await exists(join(projectDir, RECOVERY_FILE))), "missing recovery file must not be recreated");

  // 12. Recover with a malformed recovery file fails and leaves files untouched.
  const malformedRecovery = '{"version":1,"codes":["FAKE_RECOVERY_PLACEHOLDER_ONLY"]}\n';
  await writeFile(join(projectDir, RECOVERY_FILE), malformedRecovery);
  const malformed = runAuto(["recover", "--overwrite"], NEW_PASSWORD);
  assert.equal(malformed.status, 1, "recover with malformed recovery file must exit 1");
  assert.ok(
    /\.env-secret-recovery\.json/.test(malformed.stderr),
    "malformed recovery file must name the recovery file",
  );
  assertNoLeak(malformed, codes2);
  for (const name of [".env.secret", ".env.local.secret"]) {
    assertSameSnap(recoverGateBefore[name], await snap(join(projectDir, name)), `${name} after malformed recovery file`);
  }
  assert.ok(
    (await readFile(join(projectDir, RECOVERY_FILE), "utf8")) === malformedRecovery,
    "malformed recovery file must remain unchanged",
  );
  await writeFile(join(projectDir, RECOVERY_FILE), recoveryText);

  // 13. Successful recover rotates secrets and recovery codes.
  const beforeRecover = {
    ".env.secret": await snap(join(projectDir, ".env.secret")),
    ".env.local.secret": await snap(join(projectDir, ".env.local.secret")),
    [RECOVERY_FILE]: await snap(join(projectDir, RECOVERY_FILE)),
  };
  const recoveredRun = runAuto(["recover", "--overwrite"], NEW_PASSWORD);
  assert.equal(recoveredRun.status, 0, "recover --overwrite must exit 0");
  const codes3 = await readRecoveryCodes();
  assert.ok(codes3.every((code) => !codes2.includes(code)), "recover must rotate all recovery codes");
  assertNoLeak(recoveredRun, [...codes2, ...codes3]);
  assert.ok(recoveredRun.stdout.includes(".env.secret"), "stdout must report .env.secret");
  assert.ok(recoveredRun.stdout.includes(".env.local.secret"), "stdout must report .env.local.secret");
  assert.ok(recoveredRun.stdout.includes(RECOVERY_FILE), "stdout must report the recovery file");
  assert.ok(
    recoveredRun.stdout.includes(`Recovery codes saved to ${RECOVERY_FILE} `),
    "stdout must report the recovery backup metadata",
  );
  for (const name of [".env.secret", ".env.local.secret"]) {
    assert.ok(
      (await snap(join(projectDir, name))).hash !== beforeRecover[name].hash,
      `${name} hash must change after recover`,
    );
    await assertLockedSecret(join(projectDir, name));
  }
  assert.ok(
    (await snap(join(projectDir, RECOVERY_FILE))).hash !== beforeRecover[RECOVERY_FILE].hash,
    "recovery file hash must change after recover",
  );
  const ignoreAfterRecover = (await readFile(join(projectDir, ".gitignore"), "utf8"))
    .split(/\r?\n/)
    .map((line) => line.trim());
  for (const line of [".env", ".env.local", RECOVERY_FILE]) {
    assert.ok(ignoreAfterRecover.includes(line), `.gitignore must still contain an exact ${line} line`);
  }
  assertSameSnap(plainBefore[".env.production"], await snap(join(projectDir, ".env.production")), ".env.production after recover");
  if (process.platform !== "win32") {
    for (const name of [".env.secret", ".env.local.secret", RECOVERY_FILE]) {
      const info = await stat(join(projectDir, name));
      assert.equal(info.mode & 0o777, 0o600, `${name} must be written with mode 0600 after recover`);
    }
  }

  // 14. After recover the new password unlocks and the old password fails.
  await rm(join(projectDir, ".env"), { force: true });
  await rm(join(projectDir, ".env.local"), { force: true });
  const afterRecover = {
    ".env.secret": await snap(join(projectDir, ".env.secret")),
    ".env.local.secret": await snap(join(projectDir, ".env.local.secret")),
  };
  const oldPasswordUnlock = runAuto(["unlock"], PASSWORD);
  assert.equal(oldPasswordUnlock.status, 1, "unlock with the old password must exit 1 after recover");
  assert.ok(
    /Invalid password or corrupted secret file\./.test(oldPasswordUnlock.stderr),
    "old password must report the package decryption message",
  );
  assertNoLeak(oldPasswordUnlock, [...codes2, ...codes3]);
  assert.ok(!(await exists(join(projectDir, ".env"))), "old password must not create .env");
  assert.ok(!(await exists(join(projectDir, ".env.local"))), "old password must not create .env.local");
  for (const name of [".env.secret", ".env.local.secret"]) {
    assertSameSnap(afterRecover[name], await snap(join(projectDir, name)), `${name} after old-password unlock`);
  }

  const newUnlock = runAuto(["unlock"], NEW_PASSWORD);
  assert.equal(newUnlock.status, 0, "unlock with the new password must exit 0");
  assert.ok(
    (await readFile(join(projectDir, ".env"))).equals(Buffer.from(ENV_TEXT)),
    ".env must be restored exactly after recover",
  );
  assert.ok(
    (await readFile(join(projectDir, ".env.local"))).equals(Buffer.from(LOCAL_TEXT)),
    ".env.local must be restored exactly after recover",
  );
  assertNoLeak(newUnlock, [...codes2, ...codes3]);
  for (const name of [".env.secret", ".env.local.secret"]) {
    assertSameSnap(afterRecover[name], await snap(join(projectDir, name)), `${name} after new-password unlock`);
  }

  process.stdout.write("PASS auto: lock, unlock, recover; gates, rotation, no secret leaks\n");
} finally {
  await rm(projectDir, { recursive: true, force: true });
  await rm(emptyDir, { recursive: true, force: true });
}
