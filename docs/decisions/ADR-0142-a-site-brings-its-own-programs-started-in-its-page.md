# ADR-0142: A site brings its own programs, started in its page by `child_process.spawn`

- **Status:** proposed
- **Date:** 2026-12-24
- **Type:** architecture
- **Decided by:** AI recommendation, owner to confirm

## Decision

A site runs a WebAssembly program it publishes itself, in its own page and under its own grants, through Node's
`child_process.spawn` with one option of the Node shim's: `inPage: { sha256, files }`. The program and each file it is
given are checked against their hashes before anything runs, and it ends with the page. Orivon ships no program, adds no
capability for it and asks no question of its own. What belongs to one port, such as which workers an app has, how they
are bundled and which npm names stand for them, lives in a plugin of the SDK, never in the shim or the browser. A Pear
desktop app's [Bare](https://github.com/holepunchto/bare) worker is the first example: its plugin ships Bare and its
native add-ons as one program, one bundle for each worker, and the `bare-sidecar` the app's code loads.

## Context

Apps that are more than a page have parts that run beside it: a worker under another runtime, a tool, a program in C or
Rust. Orivon's apps hold only what the person granted the site, so such a part must either be a real process of the
computer, which holds everything its user can do, or run inside the sandbox. The app's own code is meant to stay as it is.

`spawn` alone runs a WebAssembly program in the app's child host, on the browser's own version of the shim, until the
app's last page closes. A part that must use the version of the runtime its site was built with, and stop with its tab,
needs to run in the page.

## Alternatives considered

- **A native process started by the browser.** It is as fast as the runtime and loads any add-on, and it can do anything
  the person can. Offering it to every site is not acceptable.
- **A program shipped with Orivon.** Saves a download a site and lets the browser choose the version. It ties every app to
  one version of it, makes the browser release the way an app gets a fix, and puts another project's program and notices
  into the browser's package.
- **A runtime's own support in the shim.** It works for one kind of app and puts its names, its file layout and its
  bundler into a general package; each further kind asks for another.
- **Rewriting the app's part onto `orivon.*`.** Changes every app, which is what is meant to be avoided.

## Reasoning

A program in the page needs nothing the page does not already have: files, UDP and TCP under the site's grants, threads
under cross-origin isolation. So the person is asked nothing new, a site behaves the same on every system, and the app's
JavaScript is not edited. The hashes bind what runs to what the site's build named, and the manifest's own asset hashes
bind the files to the installed version. Node's own `spawn` is already the shim's way to run a program, so one option is
all the seam needs, and a port adds what it needs beside it as a plugin.

## Consequences

- A site downloads its program once per version; a Bare program is about 16 MB (4.5 MB compressed).
- JavaScript that computes inside such a program is many times slower than under a native runtime (QuickJS, no compiler to
  machine code), and it holds more memory.
- A native add-on not linked into a program does not load; an app that needs one builds its own program.
- What the browser must give any such program is part of its surface: cross-origin isolation, enough sockets, UDP with a
  TTL of its own, and this computer's addresses for a site that may be reached on the network.
- The licences of everything linked into a program travel with the program, not with the browser.

## Reversibility

- **Cost to reverse:** moderate. `inPage` is read by the shim each site is built with, so a published app keeps working
  with the version it was built with; the browser keeps giving the surface above.
- **What would make us revisit:** measured start or speed that real apps cannot live with, or many sites shipping the same
  program, which would argue for keeping it once by its hash.
