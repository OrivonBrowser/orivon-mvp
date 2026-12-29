# `test/apps/pinning-service/`: a pinning service for the suite

[`service.mjs`](service.mjs) is the part of the IPFS Pinning Service API the browser uses (`POST /pins`, `GET /pins`, `GET /pins/{id}`, `DELETE /pins/{id}`)
behind a bearer token, on a loopback port the OS picks. A pin it is asked for is fetched from the shared fixture network (`{ blocks: Map }`) the way a
service's node fetches from the node that announced a folder: it is `pinned` only when the folder is on that network, `queued` and then `pinning` before that
(`polls` sets how many reads), and its gateway (`GET /ipfs/<cid>?format=raw`) serves the root block of a pin it holds.

`behave` changes what it does from then on: `lie` (a pin of another content id shown as `pinned`), `fail` (pins not yet pinned become `failed` with a reason),
`funds` (the add is answered 409), `never` (a pin stays queued), `wrong-bytes` (the gateway answers the block reversed), `unauthorized-all` and `broken`
(an answer that is not the API). `requests` is every request it saw with whether it carried the token, so a test can check where the token went; `held`
lists the pins without moving any on, `pinByHand` adds one the person made themselves.

It imports nothing from `src/`, so the end-to-end suite and unit tests of `src/` share it.
