# `test/apps/integrations/component-logic/`: a site whose integration computes in a WebAssembly component

**What lives here.** `files/` is the bundle of a site, served as `component-logic.eth`, that declares two integrations: a
`standard` that defines `CALC_0_1@component-logic.eth` (`standards/calc-0-1.json`, a module of kind `crypto` whose every
function has no effect) and a `crypto` integration with `hosting: "component"` that provides it from
`logic/component-logic.wasm`, with jco's output beside it in `logic/component-logic.p2/`. The component implements `add`,
`multiply`, `divide`, `sum`, `describe`, `reverse`, a `relay` that makes a call of its own through `uses`, and a `spin` that
never returns. The entry page runs a script that calls a function of a code through `orivon.use` when it is sent a message, so a spec can ask as a page does. `site.mjs` returns the files, the declarations (the hashes they state are worked out from the bytes) and the site as
a bundle. `BUILD.md` says how the binaries were made and lists their hashes.

**The `echo` option.** A crypto integration may use only codes Orivon itself defines, and none of them takes a text and answers one, so
with `echo: true` the site also defines `ECHO_0_1@component-logic.eth` and `RELAY_0_1@component-logic.eth` (both for network nodes,
`standards/echo-0-1.json` and `standards/relay-0-1.json`) and declares two more integrations: `echo`, a network node that is a page
(`echo.html`, `echo.js`) and answers `echo` with its text behind `echo:` (the text `refuse` fails `invalid`), and `relay`, the same
component module declared as a network node, which provides `RELAY_0_1@component-logic.eth` and uses the echo code. A call of its
`relay` returns the text the page answered.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
