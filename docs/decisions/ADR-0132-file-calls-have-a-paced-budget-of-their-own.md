# ADR-0132: File calls have a paced budget of their own

- **Status:** accepted. *Provisional* on the numbers
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** AI recommendation accepted by default

## Decision
A call that names a file (`fs.*` and `DirectoryHandle`'s, `fs.userSelected` excepted) draws on a per-origin budget of
its own: 800 at once, then 800 a second, and a call past it waits its turn for at most a second before it is refused
`limit`. A listing and a whole-file read or write are also priced by the size the broker saw (one token more for each
256 names or 128 KiB), run two at a time per origin, and make the next one wait for that price, five seconds at
most. A picked folder's calls wait in a line of their own, and the writes waiting for one origin hold 512 MiB at most. The synchronous channel
draws on the same budget without waiting. Every other call keeps the shared bucket of 200 with a refill of 100 a second.

## Context
The shared bucket refuses at once. A program that touches many small files spends its time on refusals and retries:
a Python program's imports, a package loader, a database's commits. The broker runs on the main thread, so a higher
rate has to be bounded by what a hostile page can do to it
([security model](../architecture/security-model.md), T11b).

## Alternatives considered
- **A larger shared bucket.** It would raise the rate of dialling, signing and prompting calls with the file calls.
- **One price for every call.** A folder of 10,000 names costs the main thread about 25 times what looking at one file
  does, and 256 such listings in flight held it for over half a second at a time.
- **Charging the size to the budget as a debt.** The calls already admitted run before the charge lands, so the first
  burst of large ones holds the main thread, and the debt then refuses the origin's small calls.
- **A price for removing a tree.** An entry is removed once, so removals are bounded by the calls that made the entries.

## Reasoning
800 is the highest rate measured at which a page calling as fast as it can, with 256 calls in flight, kept the main
process under half of one core (stat, rename, open and close, a listing of 10,000 names). At 1,000 open and close took
0.54 of a core; at 2,500 and 5,000 it was more. Another tab's call usually waited under 50 ms at worst, with single
outliers near 100 ms on a loaded machine that no rate removed.

## Consequences
- A page that sends far more calls than are admitted keeps about one core busy refusing them, and other callers wait
  hundreds of milliseconds. This is no property of the rate: the refusing bucket did the same.
- One call on a file of 64 MiB holds the main thread for about 0.1 s, and `fs.read` on an open handle has no size cap
  and no price. A cap or a price on handle reads is not decided here.
- A call can wait longer than its page lives. A file open is then refused, since nothing would close the file; every
  other call still runs, so what a page wrote last is kept.
- A listing that says what each entry is looks each symbolic link up, and its price counts names alone: a picked folder
  of 10,000 links cost about 1.2 s of the main thread. An app cannot make links in its own files.
- A page with more than about 250 listings of very large folders in flight can see the last ones time out.
- The numbers were taken on one Linux machine. Windows and macOS were not measured.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** the broker leaving the main thread, or an app met `limit` or a stalled window in use.
