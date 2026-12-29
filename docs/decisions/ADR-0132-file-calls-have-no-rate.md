# ADR-0132: File calls have no rate and no time limit

- **Status:** accepted. Rewritten in place: it first held a paced budget of 800 file calls at once and 800 a second (`d-0840`), which `d-0849` replaces. That a call has no time limit is *provisional* (`d-1014`): the owner confirms it
- **Date:** 2026-12-23
- **Type:** architecture
- **Decided by:** owner; the time limit, AI recommendation

## Decision
A file call (`fs.*` and `DirectoryHandle`'s that show no dialog, a call on an open file handle, and the synchronous
calls) has no rate. It is never refused `limit` for being too many or too soon.

It has no time limit either. It waits for its disk, and ends with its answer or with the page. Every 15 seconds a page
asks which of the calls it has waited that long for the browser still has; one it does not have fails with `internal`.

A page sends at most eight of its file calls on its own files and open handles at once, and eight on picked folders;
of each, two listings and whole-file reads or writes. The rest wait in the page, in the order they were made.
A whole-file write of its own files is sent in the turn it was asked, since
a page may wait for it without returning to its event loop: up to 128 writes and 256 MiB unanswered per page, past
which it waits like the rest, never ahead of a call already waiting. The browser counts the same calls the same way, for a page that gets past
its preload: what waits there is bounded by the bytes it holds in the browser's process (512 MiB per origin, a waiting
call counting a few kilobytes beside its data), not by its number. A synchronous call takes no turn, since the page
stands still until it is answered; every answer carries a ticket nobody can guess and the next call shows it, so a page
that sends calls without waiting for answers has one of them run and the rest refused. Every other call keeps its rate: the shared bucket
of 200 with a refill of 100 a second, and the paced budget of calls on an open socket.

## Context
How many file calls an app makes is the app developer's business: a program that touches many small files (a Python
program's imports, a package loader, a database's commits) is doing what files are for, and a number in the browser
only slows or fails it. The broker runs on the main thread, so what has to stay true is that the browser and other
tabs keep answering while one site floods ([security model](../architecture/security-model.md), T11b).

A call the page gives up on may still be carried out. A program told that its file could not be opened, or removed, stops
half way through its work or does it twice, on a computer that was only busy: a program compiled for Linux expects the
call to wait, as its system's does.

## Alternatives considered
- **A time limit of 15 seconds, longer for a write that waits behind others.** A disk under load passes it, and what the
  app is told is then wrong.
- **A rate for file calls, large or small.** Any number is a guess about what an app needs, and the program that meets
  it sees slowness or errors it did not cause.
- **A line in the browser only.** The messages are already received when the broker holds them, and another tab's call
  waits behind them.
- **Running as many at once as the in-flight cap allows (256).** Every turn of the main loop then answers that many,
  and another tab waits for all of them, though the file system's thread pool runs only a few.
- **Starting calls in slices of the main loop.** It holds back only what the broker dispatches, not the messages
  already received.
- **A share of the main thread for synchronous calls**, a long call's answer held back for as long as it took. It bounds a
  flood too, but a build tool that lists large folders one after the other took 454 and 521 ms where it took 322 and 255.
- **No line at all.** The broker's own queue past the in-flight cap is short and refuses `limit`.

## Reasoning
Measured on one Linux laptop with Electron 44, the build with a paced budget of 800 file calls a second against this
one, in turn, twice each, under a load of 5 to 13 from other work. Times in ms; where two numbers stand, they are the
two runs. "Other tab" is another site asking for its grants and for one `stat` every 50 ms while the first floods for
5 s.

| Case | Paced | This design |
|---|---|---|
| 200 writes then 200 reads, one at a time | 275, 589 | 263, 254 |
| 1,000 `stat`, one at a time | 657, 401 | 398, 296 |
| 1,000 `stat`, 128 at once | 293, 250 | 198, 155 |
| Other tab, typical and worst, `stat` kept at 256 | 0.4 to 1.7, 41 to 52 | 0.7 to 1.3, 5 to 8 |
| Other tab, `stat` kept at 4096 | 1.4 to 132, 409 to 663 | 0.6 to 1.5, 5 to 11 |
| Other tab, open and close kept at 256 | 0.3 to 0.8, 34 to 49 | 0.7 to 1.5, 8 to 16 |
| Other tab, `stat` sent without waiting | 1.3 to 42, 222 to 655 | 0.7 to 1.8, 34 to 47 |
| Other tab, 100,000 `stat` started at once | 1.9 to 2.4, 2,226 to 2,640 | 0.8 to 1.1, 10 to 22 |
| `stat` kept at 256, answered in 5 s | 5,056, 5,055 | 29,658, 41,740 |
| `stat` sent without waiting, answered | 5,560 of 71,200 and 5,529 of 77,400, the rest refused | all of 48,570 and 60,662 |
| 100,000 `stat` started at once | 3,643 and 3,795 answered, the rest refused | all answered, in 18 s and 14 s |

Choosing the number at once, the typical wait of the other tab's `stat` while the first keeps 256 `stat` waiting was
1.3 and 0.9 ms at 8, 5.3 and 1.8 at 16, 4.3 and 3.7 at 32, 6.1 and 5.4 at 64. The times of the loops above did not
differ by more than the two runs of one number did, so eight: it keeps the thread pool's four threads busy.

The ticket of a synchronous call, before and after it, in turn, twice each, under a load of 17: the middle of seven
loops, in ms.

| Case | Without | With |
|---|---|---|
| 1,000 synchronous `stat` in a row | 269, 259 | 245, 262 |
| 300 synchronous reads of 4 KiB | 97, 75 | 84, 79 |
| 30 synchronous listings of 12,000 names | 288, 326 | 306, 291 |

## Consequences
- A flood of file calls is answered, none refused, and another tab typically waits about a millisecond, under 50 ms at
  worst in these runs.
- A page's calls past eight wait in the page, so one that starts very many is bounded by its own
  memory.
- Calls that take long (a slow disk, a large file) hold the turns of the calls behind them. A drive that never answers
  holds its calls until the page leaves; a picked folder has a line of its own, so the app's own files go on.
- A synchronous call takes no turn and can overtake asynchronous calls made before it. It blocks its own page, and
  only a main frame has the channel, so a page has one at a time. The first of a document is asked twice, for its ticket.
- A page that makes synchronous calls one after the other is never held back, so other tabs share the main thread with
  it a call at a time: one listing of 100,000 names holds it for about 65 ms.
- Large reads, listings and writes still cost the main thread their own time, two at a time.
- Not measured: listings of a large folder without waiting, reads of tens of megabytes, renames, picked folders, Windows
  and macOS.

## Reversibility
- **Cost to reverse:** cheap
- **What would make us revisit:** the broker leaving the main thread, or a tab that stops answering while a site works
  on its files.
