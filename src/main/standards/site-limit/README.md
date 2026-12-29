# `src/main/standards/site-limit/`: the question a site's spent daily limit puts to the person

**What lives here.** What becomes of a site's call of a metered group (`LLM_0_1`'s `respond`) that is refused because the site has used its daily limit,
its own or the figure it is held to through an integration. The router does not fail such a call at once: it hands the refusal to the asker made here and
waits for the answer, no longer than the call's own deadline. The asker puts one question over the tab the call came from. A raise sends the call on to the
provider as if it had never been refused; keeping the limit, an Escape, a closed tab, a new page in it or the deadline fails it `limit` with the reason `budget`, as
before, and only keeping the limit or an Escape is remembered for the day: a closed tab, a new page or calls that went away answer nothing, so the next call asks
again. The wait ends a quarter of a second before the deadline, so the refusal reaches the page before the transport's own `timeout` does.

| File | What it is |
|---|---|
| `site-limit-words.ts` | the question as data: the site, the limit used in the group's unit, what that stops, a number box that starts at twice the figure and may not be set at or under what the site used or over the largest daily budget, Keep the limit first (what Escape answers) and Raise the limit, a link to Settings, and the website warning style with a second press when the caller is an ordinary website holding the grant |
| `site-limit-question.ts` | `createSiteLimitQuestions`: one question for the calls of one site and group that wait on the same thing (withdrawn when the last of them stops waiting), what each answer does, the limit kept for the day by Keep or Escape (until the next day or until the figure changes), and the counts for the report. The tab, the panel and the setters are handed in |
| `install-site-limit.ts` | the tied part: the live tab of a call, the question panel (`askQuestion`, ended by a navigation), the setters Settings uses (`budgetSettings.set`, `throughSettings.set`), the link into Settings, and the reader the report calls |

**Tied to Electron?** Only `install-site-limit.ts`, through `webContents` and the question panel. The two other files take what they need as arguments, so a
unit test hands them fakes.

**What it depends on.** [`../router-types.ts`](../router-types.ts) (the shape of an ask), [`../budget-rows.ts`](../budget-rows.ts) and
[`../site-through-settings.ts`](../site-through-settings.ts) (the setters the Settings page uses, the only way a limit is changed here),
[`../../consent/daily-budget.ts`](../../consent/daily-budget.ts) and [`../../consent/website-warning.ts`](../../consent/website-warning.ts) (the words),
[`../../shell/question/`](../../shell/question/) (the panel), and [`../../diagnostics/site-limit-hook.ts`](../../diagnostics/site-limit-hook.ts) (the counts).

**What it must never import.** The broker's grant files: a limit is read through `UseBudgets.spent` and written through the Settings setters, never by a path
of its own. Nothing here is told an integration's own budget, which is never asked about this way, or an extension.
