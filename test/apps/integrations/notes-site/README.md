# `test/apps/integrations/notes-site/`: an integration that may use a code with a group that writes

**What lives here.** `files/` is the bundle of a site, served as `notes.eth`, that defines `NOTES_0_1@notes.eth` (`standards/notes-0-1.json`)
and the page that answers it (`notes.html`, `notes.js`). The standard has two groups: `read`, whose function `list` answers how many notes
there are, and `write`, whose function `add` keeps one more. `window.notesState()` lists every function the page was asked, so a spec can tell
a call the browser refused from one it sent here.

The site also defines `SCRIBE_0_1@notes.eth` (`standards/scribe-0-1.json`) and the page that answers it (`scribe.html`, `scribe.js`), an
integration that may use the first (the use is optional, so each of its groups is the person's to switch). `window.scribeCall` asks the
browser for the code afresh and calls a function of it; `window.scribeHold` keeps the handle it is given and `window.scribeHeld` calls on
that handle, as a session that began before the person changed a group does. Each answers `{ ok: true, value }` or `{ ok: false, code }`.
A spec reads them through the host seam's `call`, as it reads `notesState`.

`site.mjs` returns the files, the declarations (the hash they state is worked out from the bytes) and the site as a bundle.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
