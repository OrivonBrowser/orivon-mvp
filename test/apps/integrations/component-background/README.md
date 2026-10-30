# `test/apps/integrations/component-background/`: a site whose component keeps running between calls

**What lives here.** `files/` is the bundle of a site, served as `component-background.eth`, that declares a `standard` that defines
`TICK_0_1@component-background.eth` (`standards/tick-0-1.json`) and a `crypto` integration with `hosting: "component"` and
`background: true` that provides it from `logic/component-background.wasm`, with jco's output beside it. The component answers
`ping` and exports `background.run`, which returns at once with a failure, so the browser's supervisor sees the second instance end
each time it starts it. `site.mjs` returns the files, the declarations (the hashes they state are worked out from the bytes) and
the site as a bundle. `BUILD.md` says how the binaries were made and lists their hashes.

**What it depends on.** Nothing at runtime beyond its own files.

**What it must never import.** Anything under `src/`.
