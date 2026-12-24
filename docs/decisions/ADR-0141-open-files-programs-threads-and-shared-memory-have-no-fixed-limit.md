# ADR-0141: open files, programs, threads and shared memory have no fixed limit; above a safe value the person is asked

- **Status:** accepted; the safe values and the size of the pool are *provisional*
- **Date:** 2026-12-23
- **Type:** architecture, security
- **Decided by:** owner (no fixed limit; a safe value nobody is told about, a warning above it); the values and the pool are an AI recommendation

## Decision

A site may use 100,000 open files, and each WebAssembly program a page starts may use 64 programs, 512 threads and
256 MiB of shared memory for its whole family, with nothing declared. Above a safe value the manifest declares the
number in `capabilities.resources` and the person is asked, as a warning. No number has a ceiling.

The broker enforces the open files. It does not count programs, threads or shared memory: the grant is what the Node
shim reads through `orivon.app.grants()` before it goes above a safe value.

Every open file is a descriptor of the browser's process, so all sites share a pool: the process's soft limit less a
quarter of it (never under 512, never over 4,096). Once the pool is used up, a site already holding 64 files is refused
`limit` with `EMFILE`. A limit that cannot be read is assumed to be 1,024; Windows is taken as 8,192.

## Context

Databases, servers and programs ported from Node or native code need more than any fixed number chosen for every site.
A page's own code starts workers and allocates shared memory, and any website may do so without asking.

## Alternatives considered

- **Higher fixed limits.** Some app is past any of them.
- **Counting programs and threads in the browser.** A page reaches the same resources with plain `Worker` and
  `WebAssembly.Memory`, so a count of what goes through `orivon` would bound only the programs that are honest.
- **A pool with no reserve.** The browser's own files and sockets come from the same limit.

## Reasoning

The row tells the person what the app says it needs. For files it is also a bound; for the rest it is a statement, and
saying otherwise would claim a wall that is not there.

## Consequences

- A declared number is what the site may use, not what the computer can hold: the engine and the memory set the real
  end, and the Node shim refuses a new thread before the tab dies.
- A site can slow the computer with workers and memory whether or not it declares anything, as on any browser.
- Opening one file until refused, the browser's own process got 8,187 on Windows and 10,134 on macOS, and all of
  12,000 on Linux, where Electron raises its soft limit to the hard one. The pool is 6,144 on Windows (the C runtime's
  8,192 less 2,048) and 7,680 on macOS (10,240 less 2,560), so what is kept back covers the browser's own files. The
  end-to-end spec repeats the measurement and says what it got.
- The number of files the whole browser can hold is the system's, not Orivon's. On a system that gives few (a soft
  limit of 256 leaves no pool) each site is still sure of 64.
- Revoking the grant lowers the bound for later opens; files already open stay open.
- An origin that ends, or loses its files, with a hundred thousand of them open has them closed a few hundred in each turn
  of the main thread: closing all at once stopped it for 3 s, and this way for 0.04 s (measured on one laptop).
- A manifest that declares `resources` is refused by a browser without the capability.

## Reversibility

- **Cost to reverse:** expensive (apps declare the numbers).
- **What would make us revisit:** the engine offering a per-origin bound on workers or memory, or descriptor
  exhaustion seen in the browser's own process.
