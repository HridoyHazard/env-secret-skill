# env-secret Reference (verified against v1.0.1)

Everything below was verified on 2026-12-17 against the published tarball `env-secret@1.0.1` from the npm registry: metadata, README, and `dist/` source. Test environment: Windows, Node v22.19.0, npm 11.14.1. The npm metadata has no `repository` field, and the package reports version `1.0.0` for its own `version` command even though the installed package is `1.0.1`; `inspect.mjs` reads the real version from `node_modules/env-secret/package.json`.

Package identity: `env-secret`, version 1.0.1, published 2026-09-30, MIT, Node >= 20, dependency `argon2 ^0.41.1`, binary `env-secret` -> `dist/cli.js`.

## Command surface

Run with `npx env-secret <command>` (or the package-manager equivalent in `SKILL.md`).

| Command | Needs TTY? | Behavior |
|---|---|---|
| `init` | No | Appends missing exact `.gitignore` lines `.env` and/or `.env.local`. Preserves existing content. |
| `lock` | Yes | Encrypts present `.env` and/or `.env.local` into matching `.secret` files. Prompts for password twice. Verifies each encryption by decrypting and comparing before writing. Prints three recovery codes once. Leaves plaintext untouched. Ensures ignore lines. |
| `unlock` | Yes | Decrypts present `.secret` files. Prompts for password once. Decrypts all files before writing any. Overwrites existing plaintext without prompting. Leaves `.secret` files in place. |
| `forget` | Yes | Resets the password using one recovery code. Prompts for a recovery code, then a new password twice. Re-encrypts every present `.secret` with new codes. Old recovery codes stop working. |
| `status` | No | Prints plaintext presence, encrypted-file validity, and ignore-rule status. Does not ask for a password or decrypt. |
| `check` | No | Exits 0 only when at least one `.secret` exists, every present `.secret` has a valid format, and both `.env` and `.env.local` are exact lines in `.gitignore`. |
| `version` / `--version` | No | Prints `1.0.0` (hardcoded; not the real installed version). |
| `help` / `--help` | No | Prints usage. |

There is no configuration file, no key file, no flags, and no non-interactive password option. The CLI picks the first non-`--` argument as the command.

## Supported files

`dist/config/env-files.js`:

```js
export const ENV_FILENAMES = [".env", ".env.local"];
export function secretFilename(name) { return `${name}.secret`; }
```

Only two mappings exist:

- `.env` <-> `.env.secret`
- `.env.local` <-> `.env.local.secret`

`.env.development`, `.env.production`, `.env.test`, `.env.example`, and every other `.env.*` name are unsupported. The skill reports them and never invents a mapping.

## Interactive password prompt

`dist/cli/password.js` uses `readline` on `process.stdin` and throws unless `process.stdin.isTTY`:

```
✗ A TTY is required to enter a password securely.   (exit 2)
```

Echo is masked by a `_writeToOutput` override that writes the real text only when `/password/i` matches, otherwise writes `*`.

- `lock` prompts `Enter password:` and `Confirm password:` (both display).
- `unlock` prompts `Enter password:` (displays).
- `forget` first prompts internally with `Enter recovery code:`, which does **not** match `/password/i`, so the prompt is replaced by a bare `*`. Typing the code works; the next prompts (`Enter new password:`, `Confirm new password:`) display normally.

Because of the TTY requirement and recovery-code output, the agent must never run `lock`, `unlock`, or `forget`; the human runs them in a real terminal.

## Source-verified behaviors and quirks

- **Atomic writes**: temp file in the target directory named `.hex.env-secret.tmp`, written with mode `0600`, fsynced, then renamed over the destination. A failure cleans up the temp file and raises `Unable to safely write output file.` File modes are enforced on POSIX; Windows modes are nominal.
- **`lock`**: fails with `No .env or .env.local file found.` if neither plaintext exists. Generates three codes shaped `envsecret-<base64url>`. Attaches all three slots to every `.secret`, so the same codes work for both files. Overwrites existing `.secret` files and replaces recovery codes. Leaves plaintext bytes and mtime untouched.
- **`unlock`**: fails with `No .env.secret or .env.local.secret file found.` if no `.secret` exists. Decrypts every file in memory first; a single failure writes nothing. Then overwrites existing plaintext unconditionally with no prompt and no backup.
- **`forget`**: fails with `Encrypted environment file not found.` if no `.secret` exists. Recovers the old password from the first present `.secret`'s recovery slot. Invalid recovery code raises `Invalid password or corrupted secret file.` and writes nothing. A password mismatch writes nothing. On success, replaces every present `.secret` with new content and new slots.
- **`.gitignore` semantics**: `ensureEnvIgnored`/`ignoredEnvFiles` compare trimmed exact lines (`lines.includes(name)`), not glob behavior. A `.env*` pattern does not satisfy `check` and also causes Git to ignore `.env.secret` and `.env.local.secret`. `init` appends exact lines even when a broader pattern already exists.
- **Postinstall**: `npm install` runs `dist/scripts/postinstall.js`, which calls `ensureEnvIgnored` and appends missing `.env`/`.env.local` lines to the project `.gitignore`.
- **`check`**: no password, no decryption. Validates every present `.secret` with `parseEncryptedEnv`, which checks header and field shapes. `status` shows the same per-file conditions.

## File format

New files use `ENVHIDE:v2` (text, fields in order):

```
ENVHIDE:v2
kdf=argon2id
cipher=aes-256-gcm
memoryCost=131072
timeCost=4
parallelism=1
salt=<base64, 16 bytes>
iv=<base64, 12 bytes>
tag=<base64, 16 bytes>
data=<base64>
```

Derived key is 32 bytes; encryption is AES-256-GCM. Legacy `ENVHIDE:v1` files decrypt with `timeCost=3`, `memoryCost=65536`, `parallelism=1`. KDF parameters are bounded by validation limits (memory 65536-262144, time 3-10, parallelism 1-4); out-of-range values are rejected as invalid.

Recovery slots are appended inside each `.secret` after the main fields. The vault header is `ENVSECRET:recovery:v1` (the header line itself is stripped before appending). Each slot holds `slotN Salt`, `Iv`, `Tag`, `Data` entries derived from the recovery code.

## Programmatic API (not used by the skill)

`dist/index.d.ts` exports `encryptEnv(text, password): Promise<string>`, `decryptEnv(secret, password): Promise<Buffer>`, `parseEncryptedEnv`, `serializeEncryptedEnv`, error classes, and recovery helpers. The skill uses the CLI instead because the official CLI adds recovery slots, decrypt-and-compare verification, atomic writes, ignore management, and status/check. A wrapper around the programmatic API would have to reimplement those and would require handling the password outside the hidden TTY prompt.

## Exact error messages and exit codes

`EnvHideError` defaults to exit 1; argument/usage errors use exit 2.

| Message | Code | Trigger |
|---|---|---|
| `A TTY is required to enter a password securely.` | 2 | Interactive command without a TTY. |
| `Passwords do not match.` | 2 | Confirm mismatch in `lock` or `forget`. |
| `Password must not be empty.` | 2 | Empty password reaches validation. |
| `No .env or .env.local file found.` | 1 | `lock` with no supported plaintext. |
| `No .env.secret or .env.local.secret file found.` | 1 | `unlock` with no supported `.secret`. |
| `Encrypted environment file not found.` | 1 | `forget` with no `.secret`. |
| `Invalid password or corrupted secret file.` | 1 | Wrong password, wrong recovery code, tampered or malformed `.secret`. |
| `Encryption verification failed.` | 1 | Decrypt-and-compare self-check failed during `lock`. |
| `Unable to safely write output file.` | 1 | Atomic write failed (permissions, disk, rename). |
| `Environment configuration check failed.` | 1 | `check` failed its conditions. |
| `Operation failed.` | 1 | Unexpected internal error (stack only printed with `--debug`). |
| `Unknown command: <arg>` | 2 | Unrecognized command. |

## Test evidence

Throwaway test project under the system temp directory. Fake values only:
`FAKE_VAL_ENV_ALPHA_12345`, `FAKE_VAL_LOCAL_BETA_67890`, `FAKE_VAL_PROD_GAMMA_24680`.

1. `node selftest.mjs` (shipped with this skill): PASS. Verifies the inspector reports metadata, formats, recovery-slot counts, unsupported variants, and Git ignore state without ever emitting a seeded plaintext sentinel.
2. End-to-end PTY test driving the actual `dist/cli.js` (test-only driver using `pywinpty`; not part of the skill): **57/57 checks passed**.

Key results:

| Area | Result |
|---|---|
| `npm install --save-dev env-secret` | Succeeds; postinstall adds `.env` and `.env.local` to `.gitignore`. |
| `init` | Preserved existing `node_modules` and `.env` lines; appended only `.env.local`. |
| Non-TTY `lock` | Exit 2, `A TTY is required to enter a password securely.`, no `.secret` written. |
| `lock` with `.env`, `.env.local`, `.env.production` | Encrypted first two only; 3 unique recovery codes printed; both `.secret` files `ENVHIDE:v2` with 3 slots; password not echoed; no env values in output. |
| Plaintext after `lock` | `.env` and `.env.local` hashes and mtimes unchanged. |
| `check` / `status` | Non-interactive, exit 0, no password prompt, no env values in output. |
| Git | `.env.secret` and `.env.local.secret` added and committed without `-f`; plaintext stayed ignored and untracked. |
| `unlock` after deleting plaintext | Both files restored byte-for-byte (SHA-256 match); `.secret` hashes and mtimes unchanged. |
| Wrong password | Exit 1, `Invalid password or corrupted secret file.`, zero plaintext written, `.secret` unchanged. |
| Existing plaintext at `unlock` | Silently overwritten with decrypted content (confirms the need for the skill's data-loss gate). |
| Invalid recovery code | Exit 1, same message, `.secret` unchanged. |
| Re-`lock` | Replaced `.secret` files and issued 3 new codes disjoint from the old set. |
| `forget` with valid code | Exit 0, 3 new codes; old password rejected; new password restored byte-identical files. |
| Unsupported variant | `.env.production` never produced a `.secret` and was reported in `inspect` with `likelySecret: true`. |

The temp test project and test virtualenv were removed after verification.

## Security model and limits

- Passwords are never stored. The password exists only in the user's password manager or memory.
- Recovery codes are shown once at `lock`/`forget` time and embedded (encrypted) as three slots in each `.secret`; no separate recovery file exists.
- Losing both the password and all recovery codes makes decryption impossible.
- Recovery codes are not globally one-time: old Git revisions or copies of `.secret` retain old slots until the source secrets are rotated.
- An attacker holding a `.secret` can attempt offline password guesses against Argon2id; use a long, unique password.
- Changing the encryption password does not revoke secrets already exposed in Git history; rotate the actual credentials.
- Plaintext remains on disk after `lock` until the user removes it. The skill never removes it automatically.
