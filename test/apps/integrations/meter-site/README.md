# `test/apps/integrations/meter-site/`: an integration that spends a metered amount

**What lives here.** `files/` is the bundle of a site, served as `meters.eth`, that defines `METER_0_1@meters.eth` (`standards/meter-0-1.json`)
and the page that answers it (`node.html`, `node.js`). The standard's group `spend` is metered in tokens: `spend` answers with the tokens its
request says to report, `silent` answers without saying how many it used, `stream` streams that many words, one every so many milliseconds,
and ends with the tokens its request says to report (its request may carry a `pad` of text that is only input to count), and `free` spends nothing. `window.meterState()` lists every function the page was
asked, those the browser withdrew and those whose stream was given back, so a spec can tell a call the browser refused from one it sent here.

The site also defines `RELAY_0_1@meters.eth` (`standards/relay-0-1.json`) and the page that answers it (`relay.html`, `relay.js`), an
integration that uses the first: `relay` asks `spend` for the same request inside the call it answers, so the ask serves the site that
called the relay, and `window.relayOwn` asks it on the integration's own behalf. Either answers what the meter answered, or `refused:`
and the code of the refusal. A spec reads the first through the host seam's `call`, as it reads `meterState`.

`site.mjs` returns the files, the declarations (the hash they state is worked out from the bytes) and the site as a bundle.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
