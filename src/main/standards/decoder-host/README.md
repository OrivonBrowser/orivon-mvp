# `src/main/standards/decoder-host/`: the process that runs a third party's decoder

**What lives here.** The utility process that runs a WebAssembly decoder, and the main process's side of it.
[`entry.ts`](entry.ts) is the process entry; [`run-decode.ts`](run-decode.ts) is one decode (the file's limits read
first, then a worker thread of its own that instantiates the module with no imports and calls its decode export,
terminated at the deadline); [`protocol.ts`](protocol.ts) is what the two processes say to each other, the limits on
a decode and the cleaning of its output; [`decoder-host-supervisor.ts`](decoder-host-supervisor.ts) forks the process
on the first decode, restarts it on a backoff after a crash and lets it exit after two minutes unused
([`../../verifier/process-supervisor.ts`](../../verifier/process-supervisor.ts) is its base);
[`decoder-host-launch.ts`](decoder-host-launch.ts) is the only file that touches Electron.
[`../decoder-runner.ts`](../decoder-runner.ts) is the caller.

**Tied to Electron?** `entry.ts` and `decoder-host-launch.ts`. `run-decode.ts` needs `node:worker_threads` only and
runs under plain vitest.

**What it depends on.** [`../../../standards/wasm-limits.ts`](../../../standards/wasm-limits.ts),
[`../../../standards/decoders/hidden-characters.ts`](../../../standards/decoders/hidden-characters.ts) (how a character that draws as nothing is spelled),
[`../../verifier/process-supervisor.ts`](../../verifier/process-supervisor.ts), [`../../diagnostics/host-fork.ts`](../../diagnostics/host-fork.ts) (how the process is forked, with its output piped to the log) and `node:worker_threads`.

**What it must never import.** A network or storage module: a decoder gets none, and this process hands it none.

**Owner stream.** `broker`.

## Design notes

**A worker per decode, in a process of its own.** A decoder that loops is stopped by terminating its worker, which
leaves the process serving the next decode; one that takes the process down is a crash the supervisor restarts. The
deadline starts when the worker reports it is up, so a slow start is not charged to the decoder, and a worker that
never comes up is abandoned after a second.

**The limits are read before the file is compiled.** `checkWasmLimits` refuses an import, a memory without a
declared maximum (a maximum above 256 pages, a shared or 64-bit memory), a table without a bounded maximum and a
file over 1 MiB, so memory cannot grow past 16 MiB and nothing a decoder declares reaches outside it. The runner
checks too, to refuse early; the host checks again because it does not trust its caller.

**The host answers `busy` past four decodes at once.** The runner maps it to `unavailable`, so a flood of decodes
shows the call without plain facts instead of queueing behind a stuck decoder.
