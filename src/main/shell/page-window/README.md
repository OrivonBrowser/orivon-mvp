# `shell/page-window/`: an app's second window

A registered app's page (main frame) that calls `window.open` with window features is asked about in its tab: "This
Web3site wants to open a page in a new Window", Open or Refuse. Every other open is what `../popups.ts` makes of it.
The rule and its reasons: T18 in `docs/architecture/security-model.md` and ADR-0135.

| File | Role |
|---|---|
| `gate.ts` | Which opens are asked about, the question, holding the load, and what Open makes. No Electron import at run time |
| `line.ts` | One question at a time for a tab, three waiting, the rest refused |
| `held-guard.ts`, `held-pages.ts` | What the page may not do before the answer. `ask-question.ts` and `install-downloads.ts` read `isHeldPage` |
| `for-tab.ts` | The gate with one tab's shell behind it |
| `open-page-window.ts`, `marks.ts` | Making the window, and which windows are page windows. `window.ts` binds the maker |
| `page-window-tabs.ts` | Its one tab; every other open goes to an ordinary window. A page a routed app opened stays in the app's session (`../held-route.ts`) in either |
| `setup-page-window.ts`, `features.ts`, `min-width.ts` | Title, `resizeTo` and `moveTo` (ignored while a popup or a question of the tab is open), size and place kept on screen, never narrower than the site's name needs |

The window is `../window.ts`'s own with `pageWindow: true`: the same frame, chrome view, tab code, panels and
questions, with one bar in place of the tab strip and toolbar (`src/renderer/styles/page-window.css`), whose address
`src/renderer/chrome/page-window-address.ts` writes. It takes no
part in the session, window state or tab groups.
