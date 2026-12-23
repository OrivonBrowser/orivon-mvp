# `src/broker/transport/`: why the code has its shape

This holds why the code here has the shape it has, and is read only when changing a decision made here. [`README.md`](README.md) is the map.

**A call whose size is not in its name is priced after it** ([`weighed-calls.ts`](weighed-calls.ts)). A listing and a
whole-file read or write cost more main-thread time the larger the thing is, and only the broker knows the size. Each
runs two at a time per origin, and the next one waits until the last one's price has passed, so no page can start
many large ones before the first is paid for. The wait is five seconds at most, whatever the size, so that one very large file
does not fail every listing and read behind it. Removing a tree is not priced: an entry is removed once.

**A picked folder's calls have a line of their own.** A call keeps its turn until it settles, also after its caller
stopped waiting, so reads on a network drive that no longer answers never give theirs back: such a drive stops its own
line, the picked folders', and that stays. The app's own files keep theirs. What waits is counted in bytes over both,
so an app that has 512 MiB of writes waiting for such a drive is refused a write to its own files until they give up.

**What waits is bounded in number and in bytes**, because a waiting write keeps its bytes in the browser's process, and
a call whose caller has stopped waiting leaves the line at once.

**A file open that waited longer than its page lived is refused.** An origin's handles are closed once, when its last
page goes, and nothing would close one opened after that. Every other paced call still runs, so what a page wrote just
before it closed is kept.

**The synchronous channel draws on the path budget without waiting**, because the renderer is blocked until it is
answered and waiting would block the main thread too. It may spend into debt past what the waiting calls owe, so a
burst of asynchronous calls does not make every `readFileSync` fail; past that it is refused `limit`.
