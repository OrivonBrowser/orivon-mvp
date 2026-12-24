# ADR-TBD: A site brings its own Bare as a WebAssembly program

- **Status:** proposed
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation, owner to confirm

## Decision

The Bare worker of a Pear desktop app runs from files the site itself publishes in `bare/`: a WebAssembly program that
is Bare and its native add-ons linked together, one bundle for each worker entry, and `worker.json` naming each with its
SHA-256. The Node shim's `bare-sidecar` starts it on the WASIX host, in the page's own sandbox, over the site's own
`orivon.fs` and `orivon.net`. Orivon ships no Bare for it, adds no capability for it and asks no question of its own.

## Context

A Pear desktop app is an Electron window and a worker that runs under [Bare](https://github.com/holepunchto/bare), with
native add-ons for its storage and its UDP transport. Orivon's apps hold only what the person granted the site, so the
worker must either be a real process of the computer, which holds everything its user can do, or run inside the sandbox.
The app's own code is meant to stay as it is.

## Alternatives considered

- **A native Bare process started by the browser.** It is as fast as Bare and loads any add-on, and it can do anything
  the person can. Offering it to every site is not acceptable, and one kept for developers someone vouches for was not
  taken either.
- **One `bare.wasm` shipped with Orivon.** Saves a download a site and lets the browser choose the version. It ties every
  app to one version of Bare and of each add-on, makes the browser release the way an app gets a fix, and puts
  another project's program and notices into the browser's package.
- **Rewriting the worker onto `orivon.*`.** Changes every app, which is what is meant to be avoided.

## Reasoning

A program in the page needs nothing the page does not already have: files, UDP and TCP under the site's grants, threads
under cross-origin isolation. So the person is asked nothing new, a site behaves the same on every system, and the app's
JavaScript is not edited. The hash in `worker.json` binds what runs to what the site declared, and the manifest's own
asset hashes bind `worker.json` to the installed version.

## Consequences

- A site downloads the program, about 16 MB (4.5 MB compressed), once per version.
- JavaScript that computes is many times slower than under native Bare (QuickJS, no compiler to machine code), and a
  worker holds more memory.
- An add-on that is not linked into the program does not load; an app that needs one builds its own program.
- What the browser must give any such program is part of its surface: cross-origin isolation, enough sockets, UDP with a
  TTL of its own, and this computer's addresses for a site that may be reached on the network.
- The licences of everything linked into the program travel with the program, not with the browser.

## Reversibility

- **Cost to reverse:** moderate. The format of `bare/` is read by the shim, so it changes with a `format` number; an app
  already published keeps its own program.
- **What would make us revisit:** measured start or speed that real apps cannot live with, or many sites shipping the
  same program, which would argue for keeping it once by its hash.
