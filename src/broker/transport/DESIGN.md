# `src/broker/transport/`: why the code has its shape

This holds why the code here has the shape it has, and is read only when changing a decision made here. [`README.md`](README.md) is the map.

**A call whose size is not in its name is priced after it** ([`weighed-calls.ts`](weighed-calls.ts)). A listing and a
whole-file read or write cost more main-thread time the larger the thing is, and only the broker knows the size. Each
runs two at a time per origin, and the next one waits until the last one's price has passed, so no page can start
many large ones before the first is paid for. Removing a tree is not priced: an entry is removed once.

**The synchronous channel draws on the path budget without waiting**, because the renderer is blocked until it is
answered and waiting would block the main thread too. It may spend into debt past what the waiting calls owe, so a
burst of asynchronous calls does not make every `readFileSync` fail; past that it is refused `limit`.
