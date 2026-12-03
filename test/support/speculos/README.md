# `test/support/speculos/` -- a Ledger Nano X in software for a spec

**What lives here.** A Nano X a spec can plug into this machine: [Speculos](https://github.com/LedgerHQ/speculos) running Ledger's
Ethereum app 1.22.5 in a Docker container, behind a virtual USB device (`../virtual-hid/`) that carries Ledger's ids (`2c97:4011`) and answers
like the real one. Chromium's own HID stack sees a Nano X, so the code under test (WebHID, the shell's chooser and strip, a page's own framing of
APDUs) runs as it does with the hardware. The screen and the two buttons are Speculos' own: `press()` and `screen()` drive them, and
`review()` answers what a signature draws the way a person does.

| File | What it is |
|---|---|
| [`speculos.ts`](speculos.ts) | `speculosAvailable()`, `startSpeculos()` (the container, on Docker's bridge, with `press`, `screen`, `logs`, `stop`), `review()` and `plugEmulatedNanoX()`, which starts both halves and returns one `stop()` |
| [`build-app.ts`](build-app.ts) | `ensureEthereumApp()`: builds the Ethereum app from Ledger's source at a pinned tag, once, in Ledger's own builder image (`make` with `$NANOX_SDK`), into the cache. `node test/support/speculos/build-app.ts` builds ahead of a spec |
| [`responder.ts`](responder.ts) | The virtual device's responder, run inside the virtual-HID container: it rebuilds each APDU from the host's 64-byte packets on the channel the host chose, sends it to Speculos' APDU port, and frames the answer back. It answers the dashboard (BOLOS) commands itself, because Speculos exits when its app quits, and replugs the device after the host opens or quits an app, as a real one leaves the bus then |
| [`tests/`](tests/) | The responder's framing and dashboard, the build's commands, and the device against a real kernel and a real Speculos |

**What it depends on.** Linux with `/dev/uhid` and Docker (the same as `../virtual-hid/`), the images `ghcr.io/ledgerhq/speculos` and
Ledger's `ledger-app-builder-lite` (pulled on first use), and, once, the network for Ledger's source. Nothing from `src/`.

**What it must never do.** Publish a port or reach anything but Docker's bridge and, on the first build, GitHub and the image registry. Be
funded: the seed's recovery phrase is published with Speculos, so its accounts (the first is `0xDad77910DbDFdE764fC21FCD4E74D71bBACA6D8D`)
are never sent a coin, on a mainnet or a testnet.

## Use

```ts
import { plugEmulatedNanoX, review, speculosAvailable } from '../support/speculos/speculos.ts'

const why = await speculosAvailable() // true, or the reason it cannot run here
const nano = await plugEmulatedNanoX({ serial: 'SN-1' }) // build and pull on the first call; a few minutes
// A browser launched now lists a Nano X; stop() in a finally unplugs it and removes the container.
const pending = askTheAppToSign() // a signature waits for the person
await review(nano.speculos, 'approve') // right through the review screens, then both buttons on `Sign ...`; 'reject' ends on `Reject ...`
await pending
await nano.stop()
```

Plug the device before the browser starts: a hotplug does not reach a run's private network namespace. A spec skips with `speculosAvailable()`'s
reason in its name, never silently; `ORIVON_REQUIRE_SPECULOS=1` turns that skip into a failure.

Run a spec through `heavy`, which runs Docker one run at a time:

```
node scripts/build/build-e2e.mjs
HEAVY_WAIT_S=3600 ~/.claude/orivon-fleet/bin/heavy node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ledger-account.test.ts test/support/speculos
```

## Settings

| Variable | Default | Meaning |
|---|---|---|
| `ORIVON_SPECULOS_CACHE` | `$XDG_CACHE_HOME/orivon-speculos`, else `~/.cache/orivon-speculos` | Where the built app is kept (`apps/app-1.22.5-nanox.elf`) |
| `ORIVON_SPECULOS_IMAGE` | `ghcr.io/ledgerhq/speculos` | The emulator's image; name a version to repeat a run exactly |
| `ORIVON_REQUIRE_SPECULOS` | unset | `1` makes a missing Docker or `/dev/uhid` a failure instead of a skip |

## Design notes

- **Ethereum 1.22.5 is the floor.** Ledger's own clients refuse an older app and quit it to look for an update on Ledger's servers. The app
  is built here, from the tag `nanox_2.7.1_1.22.5_sdk_v26.6.2`, with the SDK of the builder image pinned by digest (v27.1.2), because Ledger publishes no binary for Speculos. The build is capped at 2 cores and
  3 GB and runs as the caller, so the files in the cache stay theirs; the source tree is removed after it.
- **The container is reached by its address on Docker's bridge**, not through a published port: that address answers from the host, from the
  virtual-HID container (which shares the host's network) and from a run's private network namespace, and two runs cannot collide on a port.
- **The screen is read as events.** Speculos reports each line it draws; `press()` forgets what was drawn first, so the lines read after it
  are the screen the press led to. On a Nano X a signature draws `Review message` (or `Review transaction`), the fields, then `Sign ...`
  and `Reject ...`; both buttons on one of those answers.
- **The device is the Nano X's USB id, not Speculos'.** A client that filters on `2c97` finds it; the responder opens with the Ethereum app, as
  a Ledger that was left in it.
