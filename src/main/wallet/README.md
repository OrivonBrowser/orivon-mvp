# `src/main/wallet/`: the built-in Account's keystore, its first start, and what it says of itself

**What lives here.** The built-in wallet as the main process starts it. `keystore.ts` keeps the recovery phrases of this
profile in `<userData>/wallet/keystore.json`, each sealed with the OS keyring through `safeStorage`'s asynchronous calls.
`first-launch-account.ts` makes the first account, `Main account` of twelve words, the first time a profile starts, once
and without a question. `wallet-health.ts` turns what the keystore and the first start found into the Account's health, which
the Health view and the Available networks popup show (`Needs setup: no OS keyring`). `builtins.ts` is the Account's row in
the registry (`builtin:orivon-mnemonic`, `Main account (this computer)`), appended to
[`../integrations/builtins/index.ts`](../integrations/builtins/index.ts). `wallet-subsystem.ts` starts all of it after the
app is ready, below the broker, and `test-wallet-seam.ts` is the test build's way to give a run an account without a keyring.

| File | Job |
|---|---|
| `keystore.ts` | `Keystore`: open, list (never opens a seal), create, import, `phraseOf`, and the one writer every change goes through |
| `first-launch-account.ts` | `createFirstLaunch`: decides, once per process, between private, a test account, an existing keystore, a new account and needs-setup |
| `wallet-health.ts` | `accountHealth` (pure) and `walletHealth`, the object the registry's health reads and listens to |
| `builtins.ts` | the Account's registry row |
| `wallet-subsystem.ts` | starts the keystore and the first start, wires the health; `walletKeystore()` gives later packages the one keystore |
| `test-wallet-seam.ts` | `ORIVON_TEST_WALLET_MNEMONIC` and `__orivonDevWallet`, compiled out of an ordinary build |

**Tied to Electron.** `wallet-subsystem.ts` only (`safeStorage`, the subsystem context). The rest takes a `SafeStorageLike`
and runs under plain vitest against a temp folder and a fake keyring.

**What it depends on.** [`../keyring/seed-store.ts`](../keyring/seed-store.ts) (`SafeStorageLike`, `hasRealKeyring`),
[`../../broker/adapters/atomic-write.ts`](../../broker/adapters/atomic-write.ts), [`../../wallet/keys/mnemonic.ts`](../../wallet/keys/mnemonic.ts)
(the phrase's one canonical form and a new phrase), [`../../integrations/registry-edit.ts`](../../integrations/registry-edit.ts) (the row's type),
[`../passwords/dev-password-storage.ts`](../passwords/dev-password-storage.ts) (the test build's stand-in keyring) and the subsystem context.

**What it must never import.** [`../../renderer/`](../../renderer/), the broker's grants or policy, or anything that opens a
connection. `keystore.ts` and `first-launch-account.ts` stay `electron`-free. A phrase leaves `keystore.ts` only through
`phraseOf`, and only a package that signs or shows it to the person may call that.

**Owner stream.** `broker`, with the rest of the wallet.

## Design notes

**A first start is the absence of a keystore, nothing else.** `first-launch-account.ts` makes an account only when the
wallet folder holds neither `keystore.json` nor a copy of one that was set aside. A keystore with no accounts is the
person's doing and is not a first start. A keystore that cannot be parsed or has the wrong shape is renamed to
`keystore.json.unreadable-<time>-<digits>`, a name of its own each time, and never written over. A seal the keyring will not
open (a locked keyring, a changed backend) leaves the file where it is and marks that account locked; listing never opens a
seal. Taking a locked keyring for a first start would silently put a new account where the person's own is.

**One writer, over the latest state.** Every change to the file (create, import, re-seal after a rotated key, and the rename
and backed-up flag later) is a job in one queue, and each job writes the accounts held when it starts, copying every other
account's sealed bytes verbatim and asking the keyring again whether it is real. A write is never fire-and-forget, as the
identity seed's re-seal is: each is a read-modify-write of the whole file, so two unqueued writes would drop an account.

**The keyring is asked after the app is ready.** Before it, Electron names no storage backend, which this code reads as no
keyring. The first start therefore runs in the subsystem's `afterReady`, is not awaited (an unlock prompt must not hold the
start), and ends in a health change.

**A private runtime creates and imports nothing, and says so from the process, not from the keyring.** `createFirstLaunch` decides
`private` from `ctx.privateSession` before it reads the test phrase or looks at the folder; the keystore refuses create,
import and reveal alike, and copies no key material into the private directory. With the switch on, the private runtime signs
from the opening profile's keystore, wired by the signer package; until then the row is listed but cannot sign, and the refusal
of `phraseOf` stands. A private process inherits the environment of the window that opened it, so a real or fake keyring
and a test phrase reach it, and neither may matter. The Account's row is listed in a private window only when the person turned
on Allow in private windows for it in a normal window (a new Account row answers no); creating or importing there stays refused.

**An import with no keyring lives in memory.** The phrase is kept as a string until the process ends and is never written.
`persisted: false` tells the caller, so a page can say the account will be gone after a restart.

**An opened phrase is a string.** A JavaScript string cannot be zeroed. The signer's process boundary, not this folder, is what
keeps the phrase from the rest of the browser; this folder keeps it from the disk.
