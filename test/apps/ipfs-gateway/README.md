# `test/apps/ipfs-gateway/`: a trustless IPFS gateway for the suite

[`gateway.mjs`](gateway.mjs) builds the sites an end-to-end test names into UnixFS DAGs when it
starts, then serves their blocks the way a public trustless gateway does (`?format=raw`), the
signed IPNS record of each site named in `ipnsKeys` under a key made at start (`?format=ipns-record`,
the key in `keys`, and the same record as a name service's `/name/<key>` answers it), and DNSLink TXT answers in the JSON form of DNS-over-HTTPS. A file is text or
bytes. It logs every request, so a test can count what the verifier asked for; it can flip one byte
in any file's block, so a test can watch the verifier refuse it; `failNext` makes a file's block answer
a status (a 502, say) for its next few requests and then serve it, as a gateway that is briefly
unwell does; `blockDelayMs` holds every block
answer that long, as a slow public gateway does, `delayNext` holds one file's block back for its next requests only, and `hold` answers none of a file's requests until the test releases it, so a page that waits on the file waits for as long as the test needs; `linkBytesPerSecond` makes every block answer share one link of that speed, so an app of many blocks takes as long to arrive as it would over one slow connection; and `hang` answers nothing at all, as a dead one
behind a proxy does. Started with `features: 'add,pin'` it also answers as a node that adds and keeps
content for the partition key every request carries: `pinsOf` reads one partition's pins and `holdPins`
seeds them, so a test can start the browser with pins an earlier run left. With `car` among the features it
also takes a CAR whole (`/orivon/import`: every block checked against its content id and the blocks the DAG under the
root, answered `400` otherwise, and `507` past `importCapBytes`), `lieOnNextImport` makes the next import name another
root, and `setFeatures` changes what `/health` advertises while the node runs. With `provide` and `ipns` among them it answers as a node that publishes: `/health` also names
`sealed-keys`, the key routes (`/orivon/ipns/keys`, `/orivon/ipns/keys/<label>` to delete one, `/orivon/ipns/publish`) need the scope in `x-orivon-keys` and keep each scope's keys apart from the partition's pins,
`GET /orivon/publishing` counts what it holds, `reachable` and `setReachable` say whether `GET /orivon/provided` finds the node dialled, `punch` and `setPunch` give it the word a node that punches gives there (`checking`, `ready`, `symmetric-nat` or `no-public-relay`) with the counts of hole punching in `GET /orivon/publishing`, and `keysLocked` makes every key route answer `503 {"error":"keys-locked"}` as a node whose key file the secret does not open does;
With `ipns-publish-background` among them a publish that asks for `background` is answered with `put` (`pending` and no peers while `setPending(true)` holds the puts, else `done`), the record reaching the network when `finishPuts` ends them, and `publishes` lists every publish and whether it asked.
With `ipns-lifetime` among the features a name published with a `lifetimeSeconds` is valid that long (one without it ignores the field and makes a record valid for an hour), and `republish(site, target, lifetimeMs)` takes the lifetime of the record it makes, so a record already ended can be made. With `ipns-put` it keeps the records another party signed ([`name-routes.mjs`](name-routes.mjs): `POST /orivon/ipns/put`, `GET /orivon/ipns/kept` and `DELETE /orivon/ipns/kept/<name>`, at most 32, none needing a scope or a partition), puts each into the shared `network` so a peer resolves it, and lists them in `kept` and every put in `puts`.
With `providers` it answers `GET /orivon/providers/<cid>?timeoutMs&max` for no partition (the route takes none): `setProviders(cid, peers, { complete })` says who holds a CID, `setProvidersBusy` makes it answer 429, and `holdProviders` keeps every lookup running until the function it returns is called; `serveRecord(name, bytes)` serves any signed IPNS record as a name's, one that has ended or one another key signed, and a node whose features name `ipns-not-found-checked` is one whose 404 for a name means no record was found.
`PLAIN_START_FEATURES` and `PUBLISHING_START_FEATURES` are the words Orivon's own node advertises on a start without `--publish` (every start of its build keeps keys, so the key routes, a put, the kept list and the providers route answer) and on one with it (which adds `provide`, `addresses` and `punch`): a spec that proves what a page can do before the person's first yes to publishing starts the fixture with the first, one that proves an announce with the second.
`calls` lists the method, path and the two headers of every request, for a test of what a kind of request sends. Given a `tls` certificate and key it serves
HTTPS instead (`url` starts with `https://`), for a gateway an installed integration names, which must be an `https:` address;
the test tells Chromium to trust the certificate's key (`test/support/self-signed.ts`). Given `named` (a certificate and key) it also answers the same requests over HTTPS on a second
port (`tlsPort`) while `url` stays plain, for the names an integration declares: `test/support/ipfs-gateway-names.ts` maps the IPFS reader's declared gateway names to it
(`ORIVON_TEST_INTEGRATION_SERVERS`). `port` names the loopback port to listen on when a spec needs a fixed one, as a stand-in for the node on its declared port.

A test build of the shell reaches it through the verifier's test seam: fixture `.eth` names mapped
to the roots it built, and the gateways a test lists, in order (`src/main/verifier/test-seam.ts`). It
listens on a port the OS picks, on loopback, so it can never collide with the fixed ports other
fixtures and `orivon-ports` hold.
