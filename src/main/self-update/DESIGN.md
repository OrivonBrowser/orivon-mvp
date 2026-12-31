# Why self-update is shaped this way

Read this when changing a decision here; the map is [`README.md`](README.md). The decision to install updates at all is
[ADR-0302](../../../docs/decisions/ADR-0302-orivon-updates-itself-from-a-release-an-offline-key-signed.md).

**`auto-update.ts` takes everything it uses, and never rejects.** A schedule runs it with nothing above it, and an
unhandled rejection ends the browser. The reader, the installer, the clock and the question come in, so every rule that
protects the person is tested without a network or a disk.

**GitHub is asked before the person is.** The question "may updates come from GitHub" is shown only when GitHub really
has a newer signed release, so a person who is offline, or who is up to date, is never asked because a name did not
answer.

**A name that is behind counts after 24 hours.** A release is signed and pinned by hand after it is published, so a name
that lags GitHub by some hours is normal and not a reason to leave it.

**The question is not awaited by a pass.** It can stay open for hours, and a pass that waited would not notice the name
coming back.

**Switching the update off discards what was made ready**, because closing the browser would otherwise install what the
person just refused.

**A version counts as told only once its question was on screen and answered.** The state file records
`lastNotifiedVersion` after the person closed a question the panel had drawn, never before it is shown, so a release
that could not be shown (no window in use, a failed panel, a question cancelled before the toolbar was ready) is asked
about again instead of lost. `askQuestion` answers such a cancel exactly as it answers an Escape, so
`update-window.ts` learns whether the panel was up from `AskOptions.onShown`, which fires when the panel's page reports the
question drawn: the overlay page loads cold, so a question closed after the show and before the draw was never on screen
and is not counted. A question that closes unseen is asked again twice more, then waits for the next look. The told version never moves back: if "Check now" in Settings showed a newer
release while a question about an older one was open, answering the old one leaves the newer one told. A release is
counted as told when the told version is at or above it, so a newer release pulled back leaves the older one unasked. "Check now" also
counts the release it shows as told: the person has just read it. *Provisional*: whether Settings alone should leave the
question to appear is the owner's call.

**The question is asked only in a place.** `update-notice.ts` receives a `place` that is either a window in use or the
reason there is none, and calls `ask` only with a window. `askQuestion` falls back to an operating-system box when it is
given no window, which this notice must never reach. A `place` that throws (a tab's contents torn down under its window)
counts as a wait with that reason, so `tryAsk` never rejects: the retry timer runs it with nothing above it, and an
unhandled rejection ends the browser.

**Full screen waits.** `update-window.ts` additionally refuses a full-screen window and a page holding the screen, so a
video or a presentation is not interrupted. The rule is here and not in `askPlace`, which the default-browser ask shares.

**Several windows.** Only the window in use is asked, once per profile process; the other windows show nothing.
