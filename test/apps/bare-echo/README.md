# `test/apps/bare-echo/`: the app that starts a Bare worker

**What lives here.** The smallest app that declares `bare.worker`: a page with buttons that start `worker/echo.js` through
`orivon.bare.run('echo.js', ['a', 'b'])`, talk to it over its IPC connection and end it, and write what each call returned
into a data attribute of `<body>` for the spec to read. `worker/echo.js` is JavaScript only, so no add-on is built for it:
it prints `Bare.argv.slice(2)` as JSON on standard output, answers each IPC chunk with `echo:` and the chunk, and leaves
when its IPC connection ends.

**What it depends on.** Nothing. It is written for Orivon, and no template from elsewhere is in it.

**What it must never import.** Anything under `src/`.

| File | Job |
|---|---|
| `.well-known/orivon.json` | The manifest: `fs` (so the install has a question to answer) and `bare.worker` with the pack folder `worker/` and the entry `echo.js` |
| `index.html`, `page.js` | The page and its buttons: `run`, `runOther` (an entry the manifest does not list), `ping`, `endIpc` |
| `worker/echo.js` | The worker |
| `worker/pack.json` | The worker pack's list of files with their sizes and SHA-256 hashes, in the format `capability-api.md` section `orivon.bare` gives. Written by `write-pack.mjs`, and `test/capabilities/bare-echo-pack.test.ts` fails when it is stale |
| `write-pack.mjs` | `node test/apps/bare-echo/write-pack.mjs` rewrites `worker/pack.json` after a change under `worker/` |

`test/capabilities/e2e-bare-worker.test.ts` serves it on a loopback address, and from the IPFS fixture gateway under an IPNS key.
