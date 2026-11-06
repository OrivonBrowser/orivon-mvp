# `src/renderer/chrome/`: the chrome view's features

**What lives here.** The chrome view (`../index.html`, `../main.ts`) split by feature. Tied to
Electron, entirely: it runs in the chrome's `WebContentsView` on `src/preload/shell.ts`'s `orivonShell`.

| File | What it is |
|---|---|
| `context.ts` | `ChromeModule`, `ChromeContext`, `TabDecorator`; the state every module reads; `must`, `hasSite`, `anchorFor` |
| `modules.ts` | `CHROME_MODULES` and `TAB_DECORATORS`, one line per feature, and `dispatchShellEvent` |
| `tab-strip.ts` | the tabs (pinned ones in front, the rest in one scrolling run, `#tab-scroll`), the new-tab button, the empty tail, the drop mark (another window's tab, or a native drag's slot). One element per tab, kept while the tab lives: a push patches the tabs that changed, moves an element only when the order changed, and runs the decorators on a changed tab only |
| `tab-badges.ts` | a tab's pinned look, tooltip, accessible name and speaker badge (a tab its site silenced reads "Muted by site settings" and the badge does nothing); a `TabDecorator` |
| `tab-crashed.ts` | a crashed tab's mark; a `TabDecorator` |
| `contain.ts` | `contained` and `runDecorators`: one feature's throw is logged and the rest run |
| `tab-groups.ts`, `tab-group-drag.ts` | a group's chip before its first tab, the group's colour on its tabs, hiding a collapsed group's tabs, and dragging a chip to move the group |
| `tab-sleeping.ts` | a sleeping tab's dimmed, ringed icon and the word "sleeping" in its tooltip and accessible name; a `TabDecorator` |
| `tab-search-button.ts` | the button at the strip's right end that opens tab search |
| `mac-window-buttons.ts` | on macOS in full screen, where the system hides them, the window's close, minimise and full-screen buttons, drawn where the system puts them |
| `navigation.ts` | back, forward, reload, the address bar. Text typed in the field and not sent belongs to its tab: it stays when the field is left, and comes back, as typed, when its tab is in front again, until it is sent, Escape puts the address back, a choice in the dropdown is made (`address-suggest.ts` says so with an `address-chosen` event) or the tab's page moves on. A tab's text left in the field is marked `data-draft`, which `styles/address-display.css` shows in place of the elided address |
| `address-suggest.ts` | the address field's dropdown from the field's side: what is typed, the arrows, Enter and Escape (the rules are in `address-suggest-model.ts`) |
| `search-mode.ts` | the Web3 / Web2 chip at the start of the address bar's trailing marks: shown while the field is in use or empty, and all the time on a shell page, which has no site mark beside it, it runs `search.toggleMode`; a change of engine asks the open dropdown (through `address-suggest.ts`'s `address-refresh` event) to name the new one |
| `address-copy.ts` | a copy of the whole address field: the browser's own copy is stopped and main is sent the text, so the clipboard gets the address with its web link too; a part of the field is left to the browser's own copy |
| `address-display.ts` | the unfocused address over the input: the connection mark and the address in two tones (`address-format.ts` splits it), and when the field selects its text (`address-select.ts`: an entry selects, a window refocus keeps the caret). A preview of a folder kept on this computer shows the mark "Preview", the folder's short form and "Not published" instead of an address |
| `downloads-button.ts` | the downloads button in the cluster: a progress ring, a dot for what wants a look, the bubble on a click; `downloads-ring.ts` is its pure part |
| `home-button.ts` | the Home button, shown while `toolbar.home` is on |
| `reader-button.ts` | the book in the address pill while the page in front looks like an article; opens reader view |
| `password-key.ts` | the password button in the address pill: saved logins for this site, or an offer to keep the last sign-in |
| `chrome-shown.ts` | tells main (`chrome.hidden`) when the page reads hidden, so main can show it again |
| `prompt-anchor.ts` | reports the address pill's rectangle to main (`prompt.anchor`), so a prompt can open under it |
| `site-badges.ts` | the Web3 Score shield and mark (a button that opens the Web3 Score card with the site's level marked), the permissions key and its `data-missing` attribute (an app's permissions are not all granted), drawn as a dot by `styles/content-dot.css` |
| `site-access-chip.ts` | the mark in the address bar for a page that asked for the camera, a location or another permission; it opens the review bubble |
| `content-dot.ts` | a mark on the address bar's key for a site with JavaScript, images or sound switched off, or an app with an update offered: an attribute on `site-badges`'s button, drawn by `styles/content-dot.css` |
| `tunnel-button.ts` | the tunnel button, last in the address pill after the Web2 / Web2.5 / Web3 mark: shown for any page with a site, on the new tab (where it is about the tab: the tunnel its next address will go through) and on a shell page (which shows no website, so it speaks as the new tab does), purple while the page is on a tunnel and the warning colour when the tunnel does not answer (`data-tunnel`, drawn by `styles/tunnel-button.css`); its label names the tunnel the page goes through, which for a popup adopted into an app's session is the app's (`tunnelVia`); it opens the tunnels page of the site-info popup under itself, for the tab when it is on the new tab or on a website, for the browser alone on a shell page, though the colour and words are the tab's (and says "Set for this tab" on a website that goes through the tunnel its tab chose, only when main says the button is about the tab, `tunnelByTab`; a blank popup, in whatever session, and a popup whose first page has not committed, have no button) |
| `integration-chip.ts` | the status chip before the Web2 / Web2.5 / Web3 mark, which puts it ahead of the mark in the pill's Tab order too: "Asking your Ethereum node..." while the page in front, or the name it is loading, has waited half a second on a standard code. Main says whether and what (`state.integrationWait`); the words sit in a polite live region that stays in the page and is written only when they change, and the button in it shows only while there is something to say. Pressing it on a tab with a site opens the Uses page of the site-info popup; it is disabled on a tab with no site yet. A window under 900px cuts the words short, one under 640px draws the ring alone (the words stay for a screen reader and the tooltip), and one under 540px lets the level mark give way while the chip shows |
| `sharing-chip.ts` | the mark in the address bar for a page that is sharing a screen, a window or a tab; it brings back the window's sharing bar |
| `files-chip.ts` | the mark in the address bar for a page that asked the verifier for files it could not give (a stylesheet, a script), which loads a page that looks broken though the browser counts it loaded; pressing it reloads the page |
| `popups-chip.ts` | the mark in the address bar for a page whose pop-ups were blocked, with a count from two; it opens the `popups-blocked` bubble |
| `side-panel-button.ts` | the cluster's side panel button: pressed while open, disabled in a window too narrow for a panel |
| `wallet-button.ts` | the wallet button in the cluster: a press opens the wallet popover under it, and while payments are in progress (`state.paymentsInProgress`) a dot in its corner and a label that says how many (`styles/wallet-button.css`) |
| `cluster.ts` | the bookmark star, the zoom chip, the Available networks button and its dot, the profile chip, the menu button |
| `bookmark-star.ts` | the star: opens the bookmark bubble under itself, and answers Mod+D with its rectangle |
| `bookmarks-bar.ts` | the row under the toolbar: the bar's items, folder menus, the overflow button, the right-click menu |
| `bar-overflow.ts` | pure: which items fit, where an arrow key goes, what an event from main is worth |
| `bar-drag.ts` | drag to reorder the bar, or to file an item in a folder |
| `panes.ts` | the chrome's four parts as keyboard panes (F6 steps through them, main takes over past either end), the toolbar's and strip's single Tab stop, Escape back to the page, the screen-reader announcement; a module and a `TabDecorator` |
| `roving.ts`, `roving-dom.ts` | pure: where an arrow, Home or End key moves in a row that shares one Tab stop; and the keydown wiring and stop bookkeeping over a container |
| `toolbar-button.ts` | `ctx.toolbarButton(...)`: a button in one of the three toolbar slots |

**Adding a feature.** A file here with a `create<Feature>(): ChromeModule`, one line in
`modules.ts`, and its rules in `../styles/<feature>.css` with one `@import` in `../style.css`. A
module's `init` runs once, `render` on every state push, and `event` on
`sendChromeEvent(window, name, payload)` from main. A button goes through `ctx.toolbarButton`, into
`#nav-slot`, `#address-slot` or `#cluster-slot`; a slot with nothing visible in it takes no room. A
call to main with arguments is `shell.act(name, payload)`, answered by
`src/main/shell/chrome-actions.ts`; a plain command is `shell.runCommand(id)`.

**What it depends on.** `../` (icons, drag helpers, `web3-shield.ts`) and, as
types only, `src/preload/shell.ts` and the main-side state types.

**What it must never import.** `electron`, `node:*`, or anything under `src/main/` except types.

## Design notes

**The strip is rebuilt on every push,** so a `TabDecorator` re-adds what it draws each time, and
anything transient lives outside `.tab`. The strip's keys are heard on `#tabrow` by delegation, and
the focused tab is found again by its id after a rebuild.

**Modules keep their DOM in the factory's closure, not at module scope,** so importing a module
touches no `document` and a unit test can load the registry in Node.
