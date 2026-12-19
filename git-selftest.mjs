#!/usr/bin/env node
// End-to-end self-test for auto.mjs (prompt confirmation, root detection, mtime)
// and git.mjs (commit-and-push guards). Uses a throwaway project, a local bare
// Git remote, fake env values, and a fake password dialog (POSIX only).
// Needs git, npm and network access (installs env-secret@1.0.1 into the temp project).
import { spawnSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const AUTO = join(here, "auto.mjs");
const GIT = join(here, "git.mjs");
const PASSWORD = "Fake-Test-Pass-123!";
const FAKE_VALUE = "dummy-api-value-0123456789abcdef";
const posix = process.platform !== "win32";

let passed = 0;
let failed = 0;
function check(name, condition) {
  if (condition) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}`);
  }
}

function run(command, args, { cwd, env = {}, input } = {}) {
  const base = { ...process.env };
  delete base.ENV_SECRET_PASSWORD;
  const result = spawnSync(command, args, {
    cwd,
    env: { ...base, ...env },
    encoding: "utf8",
    input,
    shell: process.platform === "win32" && command === "npm",
  });
  return { code: result.status, out: result.stdout ?? "", err: result.stderr ?? "" };
}

const sh = (cwd, ...args) => run("git", args, { cwd });

const root = await mkdtemp(join(tmpdir(), "env-skill-test-"));
const remoteDir = join(root, "remote.git");
const work = join(root, "work");
const shimDir = join(root, "shim");
const pwFile = join(root, "pw.txt");
let exitCode = 0;

try {
  await mkdir(work, { recursive: true });
  await mkdir(shimDir, { recursive: true });
  run("git", ["init", "--bare", "-q", "-b", "main", remoteDir]);
  sh(work, "init", "-q", "-b", "main");
  sh(work, "config", "user.email", "test@example.invalid");
  sh(work, "config", "user.name", "Test");
  sh(work, "remote", "add", "origin", remoteDir);
  await writeFile(join(work, "package.json"), '{"name":"t","version":"1.0.0","private":true}\n');
  const install = run("npm", ["install", "--save-dev", "env-secret@1.0.1", "--silent"], { cwd: work });
  check("env-secret installed in temp project", install.code === 0);
  // The npm postinstall may create .gitignore; node_modules must stay out of Git.
  await writeFile(join(work, ".gitignore"), "node_modules/\n.env*\n");
  await writeFile(join(work, ".env"), `API_KEY=${FAKE_VALUE}\nMODE=dev\n`);
  await writeFile(join(work, ".env.local"), "LOCAL_TOKEN=local-dummy-value-9876543210zz\n");
  await writeFile(join(work, ".env.production"), "PROD_KEY=prod-dummy-value-abcdef012345\n");
  await mkdir(join(work, "src", "deep"), { recursive: true });
  await writeFile(join(work, "src", "app.js"), "console.log('hello');\n");

  if (posix) {
    const shim = join(shimDir, "zenity");
    await writeFile(
      shim,
      '#!/bin/sh\nf="$SHIM_PW_FILE"\nline=$(head -n1 "$f")\ntail -n +2 "$f" > "$f.tmp"; mv "$f.tmp" "$f"\n[ "$line" = "__CANCEL__" ] && exit 1\nprintf \'%s\\n\' "$line"\n',
    );
    await chmod(shim, 0o755);
  }
  const promptEnv = { PATH: `${shimDir}:${process.env.PATH}`, SHIM_PW_FILE: pwFile };
  const feed = (...passwords) => writeFile(pwFile, `${passwords.join("\n")}\n`);

  console.log("auto.mjs: prompt confirmation");
  if (posix) {
    await feed(PASSWORD, "different-password");
    let r = run("node", [AUTO, "lock", "--prompt"], { cwd: work, env: promptEnv });
    check("mismatched confirmation exits 2", r.code === 2 && /Passwords do not match/.test(r.err));
    check("mismatch writes nothing", !(await stat(join(work, ".env.secret")).catch(() => null)));

    await feed("__CANCEL__");
    r = run("node", [AUTO, "lock", "--prompt"], { cwd: work, env: promptEnv });
    check("cancelled dialog exits 2", r.code === 2 && /cancelled or unavailable/.test(r.err));

    await feed(PASSWORD, PASSWORD);
    r = run("node", [AUTO, "lock", "--prompt"], { cwd: join(work, "src", "deep"), env: promptEnv });
    check("lock from a subdirectory succeeds", r.code === 0 && /Locked \.env -> \.env\.secret/.test(r.out));
    check("project root reported", /Project root: /.test(r.out));
    check("secret files created at the project root", !!(await stat(join(work, ".env.secret")).catch(() => null)));
    check("no password or value in output", ![r.out, r.err].some((t) => t.includes(PASSWORD) || t.includes(FAKE_VALUE)));
    check("unsupported .env.production untouched, not encrypted", !(await stat(join(work, ".env.production.secret")).catch(() => null)));

    await feed(PASSWORD, PASSWORD);
    r = run("node", [AUTO, "lock", "--prompt"], { cwd: work, env: promptEnv });
    check("re-lock without --overwrite is refused", r.code === 1 && /--overwrite/.test(r.err));
  } else {
    console.log("  skip prompt tests (POSIX only)");
    run("node", [AUTO, "lock"], { cwd: work, env: { ENV_SECRET_PASSWORD: PASSWORD } });
  }
  const pwEnv = { ENV_SECRET_PASSWORD: PASSWORD };
  if (!posix) run("node", [AUTO, "lock", "--overwrite"], { cwd: work, env: pwEnv });
  // Lock used the same mtime ordering real users get: encrypted copy is newer.
  const stamp = new Date(Date.now() + 5000);
  await utimes(join(work, ".env.secret"), stamp, stamp);
  await utimes(join(work, ".env.local.secret"), stamp, stamp);

  console.log("git.mjs: guards");
  const ignoreBefore = await readFile(join(work, ".gitignore"), "utf8");
  let r = run("node", [GIT, "check"], { cwd: work });
  check("check passes on a locked project", r.code === 0 && /Check passed/.test(r.out));
  check("check reports encrypted files valid", /Encrypted \.env\.secret: valid/.test(r.out));
  check("check does not change .gitignore", (await readFile(join(work, ".gitignore"), "utf8")) === ignoreBefore);

  // Untracked plaintext variant + broad ignore pattern.
  r = run("node", [GIT, "commit-push", "--message", "Add encrypted env"], { cwd: work });
  check("commit-push succeeds", r.code === 0 && /Pushed [0-9a-f]{7} to origin\/main/.test(r.out));
  const names = sh(work, "ls-tree", "-r", "--name-only", "HEAD").out;
  check("encrypted files are committed", /\.env\.secret/.test(names) && /\.env\.local\.secret/.test(names));
  check("plaintext env files are not committed", !/^\.env$|^\.env\.local$|^\.env\.production$/m.test(names));
  check("recovery file is not committed", !/env-secret-recovery/.test(names));
  const remoteNames = run("git", ["--git-dir", remoteDir, "ls-tree", "-r", "--name-only", "main"]).out;
  check("remote has the encrypted files only", /\.env\.secret/.test(remoteNames) && !/^\.env$/m.test(remoteNames));
  const ignore = await readFile(join(work, ".gitignore"), "utf8");
  check(".gitignore got exceptions for encrypted files", ignore.includes("!.env.secret") && ignore.includes("!.env.local.secret"));
  check(".gitignore ignores recovery file", ignore.includes(".env-secret-recovery.json"));
  check("git still ignores plaintext .env", sh(work, "check-ignore", "-q", ".env").code === 0);
  check("git allows .env.secret", sh(work, "check-ignore", "-q", ".env.secret").code !== 0);
  const everything = sh(work, "log", "--all", "-p").out;
  check("no plaintext value in any commit", !everything.includes(FAKE_VALUE) && !everything.includes("local-dummy-value"));

  r = run("node", [GIT, "commit-push"], { cwd: work });
  check("nothing to commit is handled", r.code === 0 && /Nothing new to commit/.test(r.out));

  // Secret-looking content in a source file.
  await writeFile(join(work, "src", "config.js"), `export const key = "AKIA${"A1B2C3D4E5F6G7H8"}";\n`);
  r = run("node", [GIT, "commit-push"], { cwd: work });
  check("AWS-style key in source blocks commit", r.code === 1 && /config\.js: AWS access key id/.test(r.err));
  check("blocked files were unstaged", sh(work, "diff", "--cached", "--name-only").out.trim() === "");
  check("error does not echo the key", !r.err.includes("AKIAA1B2"));

  // A real env value pasted into code.
  await writeFile(join(work, "src", "config.js"), `export const k = "${FAKE_VALUE}";\n`);
  r = run("node", [GIT, "commit-push"], { cwd: work });
  check("env value copied into code blocks commit", r.code === 1 && /value from a local env file/.test(r.err));
  check("error does not echo the value", !r.err.includes(FAKE_VALUE));

  // Password env var value in a file.
  await writeFile(join(work, "src", "config.js"), `// ${PASSWORD}\n`);
  r = run("node", [GIT, "commit-push"], { cwd: work, env: pwEnv });
  check("password value in a file blocks commit", r.code === 1 && /ENV_SECRET_PASSWORD value/.test(r.err));
  await rm(join(work, "src", "config.js"));

  // Private key file.
  await writeFile(join(work, "deploy.pem"), "dummy\n");
  r = run("node", [GIT, "commit-push"], { cwd: work });
  check("private key file blocks commit", r.code === 1 && /deploy\.pem/.test(r.err));
  await rm(join(work, "deploy.pem"));

  // Plaintext force-added by the user.
  sh(work, "add", "-f", ".env");
  r = run("node", [GIT, "commit-push"], { cwd: work });
  check("already-staged plaintext blocks commit", r.code === 1 && /already staged/.test(r.err) && /\.env \(plaintext env file\)/.test(r.err));
  sh(work, "reset", "-q", "--", ".env");

  // Stale encrypted copy.
  const future = new Date(Date.now() + 60000);
  await utimes(join(work, ".env"), future, future);
  r = run("node", [GIT, "commit-push"], { cwd: work });
  check("edited .env after lock is flagged as stale", r.code === 1 && /may be out of date/.test(r.err));
  r = run("node", [GIT, "commit-push", "--allow-stale", "--no-push"], { cwd: work });
  check("--allow-stale overrides", r.code === 0);

  // Plaintext lacking an encrypted copy.
  await writeFile(join(work, "package.json"), '{"name":"t","version":"1.0.1","private":true}\n');
  const keep = await readFile(join(work, ".env.local.secret"));
  await rm(join(work, ".env.local.secret"));
  r = run("node", [GIT, "commit-push", "--allow-stale", "--no-push"], { cwd: work });
  check("plaintext without encrypted copy blocks commit", r.code === 1 && /exists but \.env\.local\.secret does not/.test(r.err));
  await writeFile(join(work, ".env.local.secret"), keep);
  await utimes(join(work, ".env.local.secret"), stamp, stamp);

  // Corrupt encrypted file.
  const good = await readFile(join(work, ".env.secret"));
  await writeFile(join(work, ".env.secret"), "not an encrypted file\n");
  r = run("node", [GIT, "check"], { cwd: work });
  check("corrupt .secret is rejected", r.code === 1 && /not a valid env-secret file/.test(r.err));
  await writeFile(join(work, ".env.secret"), good);
  await utimes(join(work, ".env.secret"), stamp, stamp);

  // Non-fast-forward push is reported, never forced.
  const other = join(root, "other");
  run("git", ["clone", "-q", remoteDir, other]);
  sh(other, "config", "user.email", "o@example.invalid");
  sh(other, "config", "user.name", "O");
  await writeFile(join(other, "other.txt"), "x\n");
  sh(other, "add", "other.txt");
  sh(other, "commit", "-q", "-m", "other");
  sh(other, "push", "-q", "origin", "main");
  r = run("node", [GIT, "commit-push", "--allow-stale"], { cwd: work });
  check("non-fast-forward push fails without forcing", r.code === 1 && /nothing was force-pushed/.test(r.err));
  const remoteHead = run("git", ["--git-dir", remoteDir, "log", "-1", "--format=%s", "main"]).out.trim();
  check("remote history was not overwritten", remoteHead === "other");
  sh(work, "pull", "-q", "--rebase", "origin", "main");

  // Plaintext hidden in an earlier unpushed commit.
  sh(work, "add", "-f", ".env.production");
  sh(work, "commit", "-q", "-m", "oops");
  sh(work, "rm", "-q", "--cached", ".env.production");
  sh(work, "commit", "-q", "-m", "remove");
  r = run("node", [GIT, "commit-push", "--allow-stale"], { cwd: work });
  check("plaintext in unpushed history blocks push", r.code === 1 && /Unpushed commits contain sensitive files/.test(r.err));
  const remoteTree = run("git", ["--git-dir", remoteDir, "ls-tree", "-r", "--name-only", "main"]).out;
  check("remote never received the plaintext file", !/\.env\.production/.test(remoteTree));
  sh(work, "reset", "-q", "--hard", "origin/main");

  // Tracked plaintext.
  await writeFile(join(work, ".env.test"), "T=tracked-dummy-value-0123456789\n");
  sh(work, "add", "-f", ".env.test");
  sh(work, "commit", "-q", "-m", "tracked");
  r = run("node", [GIT, "check"], { cwd: work });
  check("tracked plaintext env is reported", r.code === 1 && /already tracked/.test(r.err));
  sh(work, "reset", "-q", "--hard", "origin/main");

  // Usage errors.
  r = run("node", [GIT, "commit-push", "--force"], { cwd: work });
  check("no force flag exists", r.code === 2 && /Usage/.test(r.err));

  console.log("auto.mjs: unlock");
  await rm(join(work, ".env"), { force: true });
  await rm(join(work, ".env.local"), { force: true });
  r = run("node", [AUTO, "unlock"], { cwd: work, env: { ENV_SECRET_PASSWORD: "wrong-password" } });
  check("wrong password fails safely", r.code === 1 && /Invalid password or corrupted secret file/.test(r.err));
  check("wrong password writes nothing", !(await stat(join(work, ".env")).catch(() => null)));
  r = run("node", [AUTO, "unlock"], { cwd: work, env: pwEnv });
  check("unlock restores files", r.code === 0 && /Restored \.env /.test(r.out));
  check("restored content matches", (await readFile(join(work, ".env"), "utf8")).includes(FAKE_VALUE));
  r = run("node", [AUTO, "unlock"], { cwd: work, env: pwEnv });
  check("unlock refuses to overwrite existing plaintext", r.code === 1 && /--overwrite/.test(r.err));
  const [p, s] = await Promise.all([stat(join(work, ".env")), stat(join(work, ".env.secret"))]);
  check("restored plaintext mtime matches encrypted copy", Math.abs(p.mtimeMs - s.mtimeMs) < 1500);
  r = run("node", [GIT, "check"], { cwd: work });
  check("git check after unlock is not stale", r.code === 0);
  check("plaintext remains ignored by Git", sh(work, "status", "--porcelain").out.split("\n").every((l) => !/ \.env$| \.env\.local$/.test(l)));

  console.log("git.mjs: check is a faithful read-only predictor");
  // A locked project with no .gitignore env lines: check must not block on the
  // plaintext files commit-push would auto-ignore first.
  const work2 = join(root, "work2");
  await mkdir(work2, { recursive: true });
  sh(work2, "init", "-q", "-b", "main");
  sh(work2, "config", "user.email", "t@example.invalid");
  sh(work2, "config", "user.name", "T");
  sh(work2, "remote", "add", "origin", remoteDir);
  await writeFile(join(work2, "package.json"), '{"name":"t2","private":true}\n');
  await writeFile(join(work2, ".env"), "K=dummy-check-value-1234567890\n");
  await writeFile(join(work2, ".env.local"), "L=dummy-local-value-1234567890\n");
  const fakeSecret = "ENVHIDE:v2\nkdf=argon2id\ncipher=aes-256-gcm\n";
  await writeFile(join(work2, ".env.secret"), fakeSecret);
  await writeFile(join(work2, ".env.local.secret"), fakeSecret);
  const newer = new Date(Date.now() + 5000);
  await utimes(join(work2, ".env.secret"), newer, newer);
  await utimes(join(work2, ".env.local.secret"), newer, newer);
  r = run("node", [GIT, "check"], { cwd: work2 });
  check("check does not block plaintext it would auto-ignore", r.code === 0 && /Missing from .gitignore/.test(r.out));
  check("check changes nothing in work2", !(await stat(join(work2, ".gitignore")).catch(() => null)));

  // Secret content the user staged by hand must fail check too, not just commit-push.
  await writeFile(join(work2, "src-config.js"), `export const key = "AKIA${"Z9Y8X7W6V5U4T3S2"}";\n`);
  sh(work2, "add", "src-config.js");
  r = run("node", [GIT, "check"], { cwd: work2 });
  check("check flags secret content already staged", r.code === 1 && /Secret-looking content in the staged diff/.test(r.err) && /src-config\.js/.test(r.err));
  check("check error does not echo the key", !r.err.includes("AKIAZ9Y8"));
} catch (error) {
  console.log(`  FAIL unexpected error: ${error?.message ?? error}`);
  failed += 1;
} finally {
  await rm(root, { recursive: true, force: true });
}

console.log(`\n${failed === 0 ? "PASS" : "FAIL"} git-selftest: ${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? exitCode : 1;
