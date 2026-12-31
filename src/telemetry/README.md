# `src/telemetry/`: measurement, consent and its disclosure

**What lives here.** Event collection, session accounting, sending, and the decidable part of the
two screens [`ADR-0004`](../../docs/decisions/ADR-0004-telemetry.md) makes non-optional: the
disclosure and the "what has been sent" page. [`ADR-0063`](../../docs/decisions/ADR-0063-telemetry-v2.md)
holds the payloads, the identity and the consent rule; [`docs/privacy/notice.md`](../../docs/privacy/notice.md)
is the text people read, and its field table is compared with the payload types by a unit test.
[`testing.md`](../../docs/development/testing.md) section 6 says why the accounting is a pure fold with
its own tests.

The screens exist. On a first run, "Enter Orivon" on the welcome screen opens a popup over the
browser, blurred behind it, titled "Support us for free through telemetry", with two identical
buttons, "Accept" and "Deny", neither preselected; it is shown only while the choice is undecided,
and the country decides nothing in it. An acceptance given under an
older `NOTICE_VERSION` brings the question back at the next start, with the lines of
`NOTICE_CHANGES` saying what changed since, and goes on counting meanwhile when it covers the reports (`REPORTS_NOTICE_VERSION`): a No to what was added then refuses that alone; a refusal is not asked again for six months. Settings has the switch,
the literal text of both messages, what was sent (the newest message of each report and month), the install ID, **Delete my
data**, and the notice.

**What runs, and when.** Telemetry starts outside a private window and with `ORIVON_TELEMETRY`
not set to `off`. A private window and an `off` run start nothing: no measuring, no machine-ID
read, no send. A development build (`npm run dev`) runs all of it against its own temporary
telemetry home, but sends to `https://telemetry.invalid/v1/`, which never answers, so every send
fails as offline does and nothing reaches the server. The e2e launch helper sets `off` and a
temporary telemetry home unless a spec opts in.

**Identity and consent are per computer and per operating-system user, not per profile.** The
consent file and, only where the machine ID cannot be read, a fallback ID live in
`<appData>/orivon-telemetry/` (a test build uses its own temporary home). Every profile process
reads the consent fresh on each send tick, so one switch governs them all. The install ID is a
keyed one-way hash of the operating system's machine ID, computed after consent; each profile
keeps its own accounting, history, queue and random `stream` under its own data directory, so
two profiles open together are both counted and summed as one computer on the server. The install ID
also keys the id a site the person allows gets for this computer (`liveInstallId`, read by
[`src/main/browser-reads/`](../main/browser-reads/README.md) only while the acceptance is live), so erasing the
statistics does not change that id and the notice says that a site can get one.

**Three messages and an erase.** A usage report (install ID, stream, country from the time zone, the profile's first-run app,
version, month, active and background seconds, seconds per site class), a site report (the
same install ID and stream, version, month and seconds per named Web3 or Web2.5 site) and a packages report (the
same identity, the month, and for each package a person added through a site on the Featured list whether it is installed and
on how many days of the month it was used: `packages.ts` keeps the days, `../main/integrations/package-counts.ts` says which
packages and `package-use.ts` when one was used) go to
`telemetry.orivonstack.com` as month-to-date totals the server upserts: when the person turns
telemetry on, ten seconds after the browser starts, once a day at a random offset, and when the
browser quits (`service.ts`'s `sendNow` and `quit`; `runner.ts`'s start send and `beforeQuit`, the
last inside the quit bound in `main/index.ts`). The country is the time zone's, looked up in the
runtime's ICU region data (`country.ts`), so no zone table is kept here beyond the four US
rule zones (`EST5EDT` and its kin) that ICU 78 and later list under no region. The
server counts a site report only when a usage report accounts for it. The erase request carries
the install ID and removes all three. The client ignores every response body. The time of the erase goes into the shared consent
record, and each profile forgets what it counted the next time it reads it (`service.ts`'s `followErase`).

**The first-run app (`flavour`).** The usage report carries the id in the profile's `flavour.json`
([`../main/flavour/`](../main/flavour/README.md)) when it is an entry of the shipped list, else `null`
(`reportedFlavour`); `buildUsagePayload` also drops anything that is not 2 to 24 lowercase letters and
digits. It rides only in the usage report, so it is never read or sent before consent, and the server
deletes it with the usage row on erase ([`ADR-0095`](../../docs/decisions/ADR-0095-the-opt-in-usage-report-names-the-app-a-tagged-installer-opened-on-first-run.md)).

**Mostly durable.** `accounting.ts`, `disclosure.ts`, `transport.ts` and `history.ts` are pure;
`runner.ts` wires them to Electron, and `store.ts` to disk.

**What it depends on.** [`src/contracts/`](../contracts/), [`src/trust/website-level.ts`](../trust/website-level.ts)
for the site class, and type-only [`src/main/registry.ts`](../main/registry.ts) for the
`Subsystem` that `runner.ts` exports.

**What it must never import.** [`src/broker/`](../broker/) internals.

**Owner stream.** `telemetry`, build step 8.

## Design notes

**`accounting.ts`'s `applyEvent` runs one event at a time in [`runner.ts`](runner.ts)**, which
persists `AccountingState` periodically, so a crash loses minutes, not a session. The
`'checkpoint'` event gives it that moment during a silent stretch, such as hours of background
seeding with no focus change. The site classes and per-site seconds are a second dimension of
the same fold: the seconds credited to the focused window's active tab go to its site key, and
the sum over the site keys equals the shell's `activeSec` for the same events.

**A Web2 site is never named, anywhere.** Only its class total exists, so there is nothing to
leak from disk or from a message. A Web3 or Web2.5 site is named only when its name is public (a
domain, an ENS name, or a site the Web3 Score provider judged); anything else is added to the
class and sent as `(unlisted)`.

**[`store.ts`](store.ts) does not debounce, unlike `BookmarkStore`.** Accounting state changes
with time, not with clicks, so a debounce would mean a write after every event. Accounting and
history are written at `checkpoint()`; the consent, a discrete decision a crash must not lose,
is written at once.

**[`transport.ts`](transport.ts) sends one aggregate payload per period, never one per event**:
`attemptSend` only ever sees a payload, never a `TelemetryEvent`. **`MAX_QUEUE_SIZE` is 1**
because ADR-0004 forbids a backlog that reconstructs the timeline; because the snapshot is a
month-to-date total the server upserts, a device offline for a day loses nothing, and one
offline across a month boundary loses the older period's closing snapshot.

**The machine ID is read only after consent, and only through injected readers.** Deriving the
ID and parsing the platform's output are pure and unit-tested; the readers (a file on Linux,
`ioreg` on macOS, `reg query` on Windows, run with no shell and a short timeout) are passed in.

**A stored acceptance carries the `NOTICE_VERSION` it was given under.** When the constant
is newer, the popup appears again, on its own at the next start. An acceptance older than `REPORTS_NOTICE_VERSION` reads as undecided until it is answered; one from there on still counts for the
reports, whatever the answer, and a No is kept beside it as `refusedNotice` ([`ADR-0301`](../../docs/decisions/ADR-0301-a-no-to-a-changed-telemetry-notice-refuses-the-change-alone.md)).
Bump `NOTICE_VERSION` with any change to a telemetry payload, raising `REPORTS_NOTICE_VERSION` with it, or to what `docs/privacy/notice.md` says about telemetry; its
bug-report section is outside it, because a report is agreed to one at a time ([`ADR-0065`](../../docs/decisions/ADR-0065-bug-reports-leave-only-on-send.md)).
