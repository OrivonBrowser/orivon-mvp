# `src/main/keyring/`: the identity seed, OS-keyring-backed or session-only

**What lives here.** `seed-store.ts` generates, persists, reads back and rotates Orivon's own
identity seed under `<userData>/identity/seed.json`. `credential-vault.ts` keeps other secrets sealed by the same
keyring, one JSON file of ciphertext by id (the site key of the model lists, and what a one-time move into a package's page reads). `electron-keychain.ts` hands it Electron's
real `safeStorage` and exposes the result as a
[`Keychain`](../../broker/secrets-contracts.ts)
([`ADR-0033`](../../../docs/decisions/ADR-0033-an-app-may-hold-an-origin-bound-secret-in-the-os-keyring.md)).
No reachable keyring means a session-only seed, never plaintext on disk
([`security-model.md`](../../../docs/architecture/security-model.md) section Cross-platform note).
A test build started with `ORIVON_TEST_PASSWORD_KEYRING=1` seals the seed with the stand-in keyring of
[`../passwords/dev-password-storage.ts`](../passwords/dev-password-storage.ts), as it does the node key vaults, so a run with no
system keyring keeps its identity across a relaunch; `ipc-subsystem.ts` chooses it, and this folder never imports it.

`LentSeed` (in `seed-store.ts`) is the read-only half: a private session is lent the profile's seed file (`--orivon-private-identity=`, a path the launch validates) and `createLentSeedReader` (`electron-keychain.ts`) reads it through the same `safeStorage`, never writing, re-sealing or creating a file. The broker uses it to open, never to seal, what an integration's principal sealed in the profile.

**Tied to Electron.** `electron-keychain.ts` only; `seed-store.ts` takes a `SafeStorageLike` and
is tested against a real temp directory.

**What it depends on.** [`../../contracts/`](../../contracts/) (types),
[`../../broker/secrets-contracts.ts`](../../broker/secrets-contracts.ts),
[`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts)'s
`writeFileAtomic`, and `electron`'s `safeStorage` in `electron-keychain.ts` only.

**What it must never import.** [`../../renderer/`](../../renderer/) code. `seed-store.ts` must
stay `electron`-free: it is the half a plain vitest run exercises.

**Owner stream.** `broker`, with the rest of `orivon.secrets`.

## Design notes

`seed-store.ts`'s comments hold its traps: an unreadable file is never overwritten (the
`'absent'`/`'unreadable'`/`'ok'` split), only async `safeStorage` calls are made, the backend
name is checked too, and a re-encrypt is fire-and-forget. A seed file this build cannot use is never moved, copied or written: the process takes a seed for
its session, and the file stays byte for byte. A seed sealed anew after a rotated key writes back the members of the file it does not know, as it read them, beside a seal they were not written with: a member that describes the old seal is out of date.
