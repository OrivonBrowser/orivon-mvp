# `src/main/consent/`: why it is built this way

The map is [`README.md`](README.md). This file holds the reasons a change here may need to revisit.

## `bare.worker` is decided by origin and is in no ordinary door

[`bare-worker-consent.ts`](bare-worker-consent.ts) decides whether an origin may run a Pear desktop app's worker as a process of
this computer (`bare.worker`, provisional):

- An origin `https://<label>.ipns.orivon` whose key is on the allow-list holds it with no question, until the person turns it
  off. The pre-grant is derived from the list at each question and is never a ledger grant, so a key leaving the list needs no
  revoke and nothing for it reaches `grants.json`.
- A loopback origin is always asked, under the highest warning level (`../shell/question/question-spec.ts`) with two presses, and a
  yes is a ledger grant of no patterns. The ledger never persists a loopback grant (T13c), `heldSync` answers it, and
  `onGrantsChanged` shows it going. The pack folder and entries the question showed are kept with it: a manifest that
  differs is asked again, and the grant is revoked when the origin's last page closes, since another program may serve that
  port later. The close is judged a microtask after the page tracker reports it, because a reload closes and opens in one step.
  A "no" stands for the page that was asked, until it loads another document: an app asks through `paths()` as it starts and
  again through `run()`. Calls that overlap from one tab share one question.
- Every other origin is refused and nothing is asked.

No Web3 Score level is read: `grant-level.ts` keeps the row's warning at Level 4, and the consent never takes a level.

**Why the kind is in no ordinary door.** `patternSetFromCapabilities` leaves `capabilities.bare.worker` out, so the first-visit
question, an update's consent, `app.requestGrant`, `grantChangedCapabilities` and the popup's off rows never see it: any of them
would otherwise offer, or grant, a program-running capability to an origin the list and the loopback rule were meant to decide.
`decideGrantRequest` reads it as not declared, and `CAPABILITY_KINDS` does not list it. The rows of the site's permissions come from
`../permissions/bare-worker-row.ts`.

**Why the person's off is its own file.** [`bare-worker-off.ts`](bare-worker-off.ts) keeps it in `<userData>/bare-worker-off.json`,
not in the ledger's decline record. That record is advisory and is cleared whole by an accepted first-visit question and by an app
update (`install-consent-ask.ts`, `update-outcomes.ts`), either of which would turn the program back on for a person who turned it
off. A file that cannot be read, or holds anything this browser would not write, no longer says whom the person turned off, so every
listed app counts as off until the person turns it on, its row says why, the report's state does too, and the file keeps that it
happened; a file that is missing is a profile that turned nothing off; a private session keeps no
file.

**Why a private session has every listed app's program off.** The program is native code with the person's rights, so what it
leaves on the computer is not in the folder a private session deletes, and a grant nobody gave in that window is the wrong
default there. The profile's own list of turned-off apps is not carried over instead, since it names sites visited, which no
private session is given (T47). The person turns an app on in the site's permissions, for that session.
