# `test/apps/integrations/confirm-site/`: an integration that publishes only when the person confirms each call

**What lives here.** `files/` is the bundle of a site, served as `confirms.eth`, that defines `CONFIRM_0_1@confirms.eth`
(`standards/confirm-0-1.json`) and the page that answers it (`node.html`, `node.js`). The standard's group `publish` is marked "confirm each
call" for `announce`, which names an address, and for `ping`, which names none; `listed` is in the group and is not marked. The page answers
`true` to `announce` and `ping` and an empty list to `listed`, and `window.confirmState()` lists every function it was asked, each `announce` with
the address its call named, so a spec can tell a call the browser withheld from one it sent here.

`site.mjs` returns the files, the declarations (the hash they state is worked out from the bytes) and the site as a bundle.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
