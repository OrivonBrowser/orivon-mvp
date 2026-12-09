# Design notes: the Swarm node

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**Ready means eight peers.** The node reports `listening` once its API answers and `ready` once `/peers`
(or `/topology`, or the `peer_set_size` its log prints when the API has no count) shows `READY_PEERS`
connected peers.

## What the report says of the node

`orivon://report` carries the Swarm package's own section, `packages.swarm` ([`../../packages/swarm/main/report-section.ts`](../../packages/swarm/main/report-section.ts)):
where the key stands (`kept`, `session` or `unused`),
whether a plain key of an earlier version is still kept (`plainLeft`), the node's calls for the chain in this run, counted by function and by how each ended (`ok`, a failure's code, or `oversized` for a call dropped for its size),
the broadcasts the gate passed and those it refused, counted by reason, and the newest batch's state in fixed words. The page that runs the node counts the calls and the broadcasts and tells them to the package's main side
([`../../packages/swarm/integration/chain-report.ts`](../../packages/swarm/integration/chain-report.ts)), with those of every run of the node since the browser started. Never an address, a key, a password,
an amount, a batch or an argument of a call.
