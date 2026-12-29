# `test/apps/integrations/stream-site/`: integrations that stream

**What lives here.** `files/` is the bundle of a site, served as `streams.eth`, that defines two standards for network nodes
(`standards/stream-0-1.json` and `standards/pipe-0-1.json`, whose functions return their result as a stream) and declares the pages that
answer them. `node.js`, loaded by `a.html` and `b.html` (two copies, told apart by `window.nodeName`), answers `STREAM_0_1@streams.eth`:
`count` streams the integers between two numbers, `trickle` one every so many milliseconds, `slow` one at once and a second after a pause,
`big` a short text and then one past what an item may carry, `stubborn` one integer and then never another, whatever is done to it, and
`ping` is a plain call. `window.nodeState()` tells what happened to each (started, withdrawn by the browser, given back), and
`window.setMode('refuse' | 'drop' | 'serve')` makes `count` fail before its first item or after it. `pipe.js` answers
`PIPE_0_1@streams.eth` from `STREAM_0_1@streams.eth`, each number times ten: `pipe` asks inside the call it answers, `pipeOwn` on the
integration's own behalf. `window.pipeState()` is its record.

`site.mjs` returns the files, the declarations (the hashes they state are worked out from the bytes) and the site as a bundle.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
