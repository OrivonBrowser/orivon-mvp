# `src/broker/transport/`: why the code has its shape

This holds why the code here has the shape it has, and is read only when changing a decision made here. [`README.md`](README.md) is the map.

**Nothing about a file call is paced.** What holds one back is how busy the browser is: only a few of one origin's run
at once (eight, ADR-0132 has the measurements), far under the in-flight cap, so a flood of them never makes the
broker's own queue refuse one. The page holds the line first ([`control-call.ts`](../../preload/surface/control-call.ts),
[`file-turns.ts`](../../shared/file-turns.ts)): a call that waits there has sent no message and its time has not
started. The broker's line is the defence against a page that gets past its preload.
A whole-file write (`fs.writeFile`) is the exception: it is sent in the turn it was asked, because a page may wait for
the file to appear without returning to its event loop (a synchronous write past the blocking channel's size), where no
answer arrives to hand a turn on. It still takes the page's large turn, past the bound, so later reads and listings
wait in the page as before; it waits behind any call already waiting; and one page has at most 128 writes and 256 MiB
of them unanswered this way, past which a write waits its turn like any call. Its time limit is as many times longer
as the large calls sent ahead of it would have taken.

A listing and a whole-file read or write can each cost the main thread a tenth of a second, so only two run at once
for one origin and the others wait their turn, while small calls go past them.

**A picked folder's calls have a line of their own.** A call keeps its turn until it settles, also after its caller
stopped waiting, so reads on a network drive that no longer answers never give theirs back: such a drive stops its own
line, the picked folders', and that stays. A call on an open handle names no folder, so it is in the app's own line,
also for a file opened in a picked folder. What waits is counted in bytes over both lines, so an app that has 512 MiB of
writes waiting for such a drive is refused a write to its own files until they give up.

**What waits is bounded in bytes, not in number**, because a waiting call keeps its payload in the browser's process.
Each counts as a few kilobytes beside its data (a small view counts the whole buffer it keeps alive), and a call whose caller has stopped waiting leaves the line at once.

**A file open that waited longer than its page lived is refused.** An origin's handles are closed once, when its last
page goes, and nothing would close one opened after that. Every other call in line still runs, so what a page wrote
just before it closed is kept.

**The synchronous channel has no line**, and takes no turn, because the renderer is blocked until it is answered: a page has one such
call at a time, and only its main frame has the channel. A page that gets past its preload is not blocked, so that is checked
([`sync-turns.ts`](sync-turns.ts)): each answer carries a ticket, and only the call that shows it runs. Nothing is timed or
counted, so a page that waits for its answers is never slowed (ADR-0132 has the measurements).
