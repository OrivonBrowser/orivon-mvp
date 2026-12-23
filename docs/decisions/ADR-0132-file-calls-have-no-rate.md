# ADR-0132: File calls have no rate

- **Status:** accepted
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** owner

## Decision
A file call (`fs.*` and `DirectoryHandle`'s that show no dialog, a call on an open file handle, and the synchronous
calls) has no rate. It is never refused `limit` for being too many or too soon. At most as many of one origin's file
calls run at once as the in-flight cap allows; a listing and a whole-file read or write run two at a time; a picked
folder's calls wait in a line of their own. What waits is bounded by the bytes it holds in the browser's process
(512 MiB per origin, a waiting call counting a few kilobytes beside its data), not by its number. Every other call
keeps its rate: the shared bucket of 200 with a refill of 100 a second, and the paced budget of calls on an open socket.

## Context
How many file calls an app makes is the app developer's business: a program that touches many small files (a Python
program's imports, a package loader, a database's commits) is doing what files are for, and a number in the browser
only slows or fails it. The broker runs on the main thread, so what has to stay true is that the browser and other
tabs keep answering while one site floods ([security model](../architecture/security-model.md), T11b).

## Alternatives considered
- **A rate for file calls, large or small.** Any number is a guess about what an app needs, and the program that meets
  it sees slowness or errors it did not cause.
- **Starting calls in slices of the main loop**, a few milliseconds a turn, one site after another. It holds back only
  what the broker dispatches, not the messages already received, which are what another tab's call waits behind.
  *Provisional*: not adopted on the measurements in Reasoning.
- **No line at all.** The broker's own queue past the in-flight cap is short and refuses `limit`, which is a refusal
  for being too many.

## Reasoning
MEASUREMENTS

## Consequences
MEASURED-CONSEQUENCES

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** the broker leaving the main thread, or a tab that stops answering while a site works
  on its files.
