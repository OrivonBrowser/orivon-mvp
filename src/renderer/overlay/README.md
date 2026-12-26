# `src/renderer/overlay/`: the one page every overlay shows

**What lives here.** The renderer side of [`../../main/overlays/`](../../main/overlays/): one HTML entry
(`index.html`, `main.ts`) that every overlay view loads, told which overlay it is by its address, and one
folder per overlay with that overlay's page (`auth-sheet/`, `bookmark-edit/`, `bookmark-folder/`, `caret-confirm/`,
`cert-error/`, `certificate/`, `chooser/`, `confirm-cover/`, `confirm-sheet/`, `downloads/`, `extension-permission/`, `extensions-menu/`, `find/`,
`https-warning/`, `install-bubble/`, `install-sheet/`, `link-status/`, `loading-screen/`, `menu/`, `node-runner/`, `omnibox/`, `password-fill/` (also the page of `password-suggest`), `password-save/`,
`popups-blocked/`, `qr/`, `question/` (also the page of `question-sheet`), `restore/`, `sad-tab/`, `screen-share-picker/`, `sandbox-notice/`, `screenshot/`, `sharing-bar/`, `shortcut-sheet/`, `side-panel/`, `site-prompt/`,
`tab-group/`, `tab-search/`, `toast/`, `web3-score/`). `pages.ts` maps an overlay's name to its page, one line each, in name order.
`kit.ts` is what a page is written against: `mount(root, overlay)`, the bridge's calls, and the parts that report
the page's height and close it on Escape. A page that throws leaves an error state, and the next show builds it again. `surface.css` and `style.css` paint the shared surface.

**Tied to Electron, entirely.** A sandboxed renderer document; it reaches main only through the bridge that
[`../../preload/overlay.ts`](../../preload/overlay.ts) exposes as `window.orivonOverlay`.

**What it depends on.** `kit.ts` and the DOM helpers and icons of [`../pages/shared/`](../pages/shared/), [`../grant-icons.ts`](../grant-icons.ts) (the question page's switch rows; the question about one integration also draws the icon main vetted for it, as a `data:` image beside its title), and
[`../web3-shield.ts`](../web3-shield.ts), the one module every surface draws the Web3 Score shield and mark from, and [`../pages/shared/web3-marks.css`](../pages/shared/web3-marks.css), the one stylesheet they look the same by (a page here takes it through `controls.css`, and a sheet of its own declares no mark or level colour). A page may
import types, never values, from its own feature's `src/main/<feature>/` directory.

**What it must never import.** `electron`, `node:*`, or a value from [`../../main/`](../../main/); another
overlay's folder; the chrome's modules.

**Owner stream.** `shell`.

## Design notes

**A page is text and a handler's replies, nothing more.** Whatever a page shows that a web page controls (a tab's
title, an address, a selection) is set as text, never as markup, and every request a page sends is validated again
by the handler in main. The bridge has four calls and no authority of its own.

**Each page's rules sit under `body[data-overlay='<name>']`,** so all the pages share one stylesheet and cannot
restyle each other. A page imports its own stylesheet; it is bundled into the one overlay entry.
