# `src/main/standards/confirm-each-call/`: the question a "confirm each call" group puts to the person

**What lives here.** What becomes of a call of a function a standard's group marks `confirmEachCall` (`../../../standards/module-format.ts`, The same question is put, every time and with no yes kept, for a call the floors confirm that no sheet of the browser asks about (`../../../standards/registry.ts`). [`docs/architecture/standard-boundary-module.md`](../../../../docs/architecture/standard-boundary-module.md) section Confirm each call), whoever the caller is but
the browser's own code: a site's `orivon.use`, an integration's `use`, or an integration's call made inside a site's chain. The router does not send such a call to
a provider at once: after the call has passed its shape, its grant and the check that some provider can answer it, the router hands it to the asker made here and
waits for the answer for as long as its asker waits: the time a page's call has starts at the yes, and a call made inside another waits no longer than that call has left. A call of a group the core answers itself (`coreAnswered`) is not
put here: the core's own answer asks, once, and a second question over it would ask twice.

| File | What it is |
|---|---|
| `confirm-sheet.ts` | the question as data, pure: the group's `words` after "asks to", that it may not be taken back, what the call tells about the person (the group's `privacy`), the standard's title, the address the call names by both its ends, what the integration learns (`learns`), the group's risk, and the buttons Not now (first, in focus, what Escape answers) and Allow (guarded). A site is named by the panel's header and an integration that calls for itself by what it is installed as |
| `confirm-gate.ts` | `createConfirmGate`: the person is asked in the tab the call came from; only an Allow lets the call go on. The yes is kept in the `YesBook` (`yes-book.ts`) for the site (the root of the chain), the standard's module code and group and the address, and is forgotten with the book's other yes answers (a Delete of the site, a clear of cached data); a call that names no address keeps nothing and is asked every time. Two calls for one site and address made together by the same caller for the same party raise one question; a call that waited on one that ended is asked for itself. The panel and the book are handed in; the gate reads nothing of what the call publishes, which is the integration's to check |
| `refusal-answer.ts` | pure: the value a refused call ends with when its function's result says a refusal as a verdict (`declined`) |
| `confirm-counts.ts` | `createConfirmCounts`: how each question, kept yes and answer by the mode ended, counted by the standard's code and group and by the four words below (at most 64 pairs; the code and group of a standard an integration installed, whatever their text, and every pair past the bound, are counted together under `other`), which the report reads through `../../diagnostics/confirm-each-call-hook.ts` as `browser.confirmCalls` |
| `install-confirm-each-call.ts` | the tied part: the question panel over the call's tab (`askInTab`), the name an integration is installed under, and the retirements a Delete of a site counts |

A No and a closed question refuse the call `denied` before any provider is asked. A function whose result says its refusals as a verdict (`refusal-answer.ts`: the standard's `verdict` choice with the word `declined`) is answered
with that verdict as its value instead, so a caller reads "declined" as the standard says, and no provider is asked. For an
AI agent the person put in Auto, the sheet is answered by the mode (`by-mode`): not asked, nothing kept, counted in the report under `confirmed-call`; with no asker installed the call is refused `unavailable`, so nothing marked goes through unasked. The log says how each call ended
(`[confirm-each-call] <module code> <group>: allowed | remembered | by-mode | declined`), never the site or the address, and the report counts the same four words for each code and group of the build's own standards (`browser.confirmCalls` of `orivon://report`: whole counts, the sixteen rows asked about most, the rest under `other`); a call that waited on a question already asked is not counted again.

**Tied to Electron?** Only `install-confirm-each-call.ts`, through the question panel. The two other files take what they need as arguments, so a unit test hands them fakes.

**What it depends on.** [`../router-types.ts`](../router-types.ts) (the shape of an ask), `yes-book.ts` (the book of yes answers, built by `install-confirm-each-call.ts`, which empties it when cached data is cleared),
[`../../publish-scan/`](../../publish-scan/) (the check and the panel's tab), [`../../shell/question/`](../../shell/question/) (the panel) and
[`../../consent/risk-scale.ts`](../../consent/risk-scale.ts) (the level a risk is shown at) and [`../../diagnostics/confirm-each-call-hook.ts`](../../diagnostics/confirm-each-call-hook.ts) (the words and the bound of the counts the report states).

**What it must never import.** A standard, a package or an integration by name: every word of the sheet is the module's own, and the marks are the module's.
Nothing here decides which functions ask; the mark does.
