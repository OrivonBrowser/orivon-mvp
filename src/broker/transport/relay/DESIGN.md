# `src/broker/transport/relay/`: why it is built as it is

The map, and the notes on the byte paths, are in [`../README.md`](../README.md).

## `datagram-pump.ts` and `datagram-sink.ts`: datagrams cross in batches

A message to another process costs some 25 microseconds of this thread whatever is in it, so datagrams that are at hand
together go as one (`../../../shared/datagram-batch.ts`). The pump gathers what one turn of the loop reads and posts it from
`setImmediate`, which runs right after the phase that reads sockets: a datagram that came alone leaves in the same turn, and
no timer is involved. A batch ends at 64 datagrams or 60 KiB, below the size at which Chromium makes shared memory for a
message. The sink takes a batch apart and judges, sends, counts and refuses each datagram as if it had come alone, and
answers those that left with one ack. The windows are counted in datagrams and bytes, never in messages, and a batch from
the page is held to the size of the longest datagram: one that waits keeps the batch it came in, so a window of batches
holds what a window of single datagrams may. `stop` drops what the pump gathered: a socket that was taken away delivers
nothing more.

Measured with `scripts/qa/udp-speed-probe.mjs` on Linux, 4 cores of a virtual machine, datagrams of 1,200 bytes over loopback, the
middle of five runs (lowest to highest), the builds taken in turn. Compare within the table only.

| MB/s | A message for each datagram | In batches, as here |
|---|---|---|
| A page to a plain socket | 15.3 (13.7 to 16.2) | 56.6 (39.6 to 66.7) |
| A plain socket to a page, 192 on their way at most | 22.0 (20.1 to 22.8) | 62.2 (58.4 to 67.1) |
| A plain socket that never waits to a page | 22.9 (20.3 to 27.0) | 68.2 (59.3 to 70.8) |

The remembered `udp.send` decision (`../../capabilities/DESIGN.md`) is in the second column: without it the first row is 48.
