# `src/broker/dns/`: the DNS messages of `orivon.net.resolve`

**What lives here.** [`message.ts`](message.ts) writes one question and reads one answer, and
[`options.ts`](options.ts) says what the broker takes from outside to ask it.

**What it depends on.** Nothing.

**What it must never import.** `electron`, `node:net`, `node:dgram` or anything that performs I/O:
the sockets are [`../adapters/`](../adapters/)'s. The reader runs in the main process on bytes a server
chose, so every length, count and compression pointer is bounded.

**Durable.** No Electron and no I/O.

Who may ask what is [`../policy/dns-question.ts`](../policy/dns-question.ts); which way a question
leaves is [`../capabilities/net-resolve.ts`](../capabilities/net-resolve.ts). Tests use the loopback
server in [`tests/dns-server.test-helpers.ts`](tests/dns-server.test-helpers.ts).
