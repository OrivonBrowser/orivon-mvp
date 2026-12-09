# `src/main/standards/confirm-each-call/`: the question a "confirm each call" group puts to the person

**What lives here.** What becomes of a call of a function a standard's group marks `confirmEachCall` (`../../../standards/module-format.ts`,
[`docs/architecture/standard-boundary-module.md`](../../../../docs/architecture/standard-boundary-module.md) section Confirm each call), whoever the caller is but
the browser's own code: a site's `orivon.use`, an integration's `use`, or an integration's call made inside a site's chain. The router does not send such a call to
a provider at once: after the call has passed its shape, its grant and the check that some provider can answer it, the router hands it to the asker made here and
waits for the answer, no longer than the call's own deadline and no longer than its asker waits. A call of a group the core answers itself (`coreAnswered`) is not
put here: the core's own answer asks, once, and a second question over it would ask twice.

| File | What it is |
|---|---|
| `confirm-sheet.ts` | the question as data, pure: the group's `words` after "asks to", that it may not be taken back, what the call tells about the person (the group's `privacy`), the standard's title, the address the call names by both its ends, what the integration learns (`learns`), the group's risk, and the buttons Not now (first, in focus, what Escape answers) and Allow (guarded). A site is named by the panel's header and an integration that calls for itself by what it is installed as |
| `confirm-gate.ts` | `createConfirmGate`: the content the call publishes is checked first when the mark asks for it (`scan`: the check before publishing, read as the site that keeps the content, or through the provider that will answer the call when the mark names a source, which is then the only provider the call goes to), then the person is asked in the tab the call came from; only an Allow lets the call go on. The yes is kept in the announcer's `YesBook` for the site (the root of the chain), the standard's module code and group and the address, and is forgotten with the book's other yes answers (a Delete of the site, a clear of cached data); a call that names no address keeps nothing and is asked every time. Two calls for one site and address made together by the same caller for the same party raise one question; a call that waited on one that ended is asked for itself. The check, the panel and the book are handed in |
| `scan-source.ts` | pure: turns the function that asks the provider answering a marked call into the `ScanSource` the check reads, for a mark whose `scan` is `{ by, list, read }`; every read that fails or answers in the wrong form is a failure the scan names, never a pass |
| `refusal-answer.ts` | pure: the value a refused call ends with when its function's result says a refusal as a verdict, with the detail the check found |
| `install-confirm-each-call.ts` | the tied part: the check before publishing, the question panel over the call's tab (`askInTab`), the name an integration is installed under, and the retirements a Delete of a site counts |

A No, a closed question and a check that held the content back refuse the call `denied` before any provider is asked; content that could not be read to be checked
refuses it `unavailable`. A function whose result says its refusals as a verdict (`refusal-answer.ts`: the standard's `verdict` choice, with `paths`, `kinds` and `reason` when it has them) is answered
with that verdict as its value instead, so a caller reads "declined", "exclude" with the paths or "ask-agent" with the kinds of finding, as the standard says, and no provider is asked. The paths, the kinds and the reason go only to the site whose content was checked: an integration in its chain gets the bare verdict. For an
AI agent the person put in Auto, the sheet is answered by the mode (`by-mode`): not asked, nothing kept, counted in the report under `confirmed-call`; with no asker installed the call is refused `unavailable`, so nothing marked goes through unasked. The log says how each call ended
(`[confirm-each-call] <module code> <group>: allowed | remembered | by-mode | declined | held-back | unscanned`), never the site or the address.

**Tied to Electron?** Only `install-confirm-each-call.ts`, through the question panel. The two other files take what they need as arguments, so a unit test hands them fakes.

**What it depends on.** [`../router-types.ts`](../router-types.ts) (the shape of an ask), [`../../announce/yes-book.ts`](../../announce/yes-book.ts) (the book),
[`../../publish-scan/`](../../publish-scan/) (the check and the panel's tab), [`../../shell/question/`](../../shell/question/) (the panel) and
[`../../consent/risk-scale.ts`](../../consent/risk-scale.ts) (the level a risk is shown at).

**What it must never import.** A standard, a package or an integration by name: every word of the sheet is the module's own, and the marks are the module's.
Nothing here decides which functions ask; the mark does.
