# `src/main/names/`: changing where a `.eth` name points

**What lives here.** `setRecord` of `NAMES_0_2`'s `manage` group, for a `.eth` name and its contenthash: the browser judges from chain state
whether the person's account may change the name, has the person's wallet sign the resolver's `setContenthash`, broadcasts what the wallet
signed, and reads the name again once a verified block holds the transaction. `../standards/builtin-providers/names.ts` is the provider
that calls it; the resolving half of the module is the verifier host's.

| File | What it is |
|---|---|
| `name-records.ts` | `createNameRecords`: the steps below over injected calls; one function, `setRecord` |
| `chain-reader.ts` | The `eth_call` of the light client as the `ChainRead` that `../../protocols/ens/manager.ts` judges with: data, a revert or an offchain lookup, and whether the client checked it, at which block. The first read of a judgement asks for the newest verified block and every other asks for the block that answer named, so the owner, the resolver and the contenthash are one state of the chain; a later read of the name is a new reader |
| `name-change-stats.ts` | What the report and the log say: a count for each way a change ended, and for each fixed word of what the judgement found |
| `install-name-records.ts` | Builds the process's `setRecord` over the router, the light client's reads, the announcer and the wallet's book; the one place that names them |

## The order

1. The name is a `.eth` name in normal form and the value one address of the three kinds (`ipfs://`, `ipns://`, `bzz://`), encoded as the
   contenthash standard says (`../../protocols/ens/contenthash-encode.ts`). Anything else is `invalid`, before anyone is asked anything.
2. The wallet gives the account (`getAddresses` of `ETH_0_1`, as the names caller): the main address. Names the person's other addresses
   hold are `not-manager` here, since a site is given no choice of address for a name change.
3. `readManagement` judges, at one verified block (the newest the light client had when its first read was answered): the owner (the ENSv2 registry's, or ENSv1's and the wrapper's for a name still held
   there), the resolver resolution reads for the name, the contenthash it holds, and whether the resolver accepts the change from the account
   (the call, in the form that resolver takes, is run without being sent, which tells an approved manager from a stranger on every resolver).
   `not-manager` and `no-resolver` are answers, with nothing signed. A name or resolver that cannot be judged is `unavailable`, in one of five
   fixed sentences (`../../protocols/ens/manager-words.ts`), which the router passes on to the page (`../standards/failure-words.ts`).
4. The addresses this browser published for the caller (`Announcer.addresses`: an IPNS key it made, a folder it announced; and the manifests of the Swarm feeds it made, `FeedKeys.manifests`) are listed, so the
   sheet can say whether the new value is one of them.
5. The wallet is asked to sign the transaction (`signTransaction` of `ETH_0_1`, as the names caller, on the site's behalf, in the site's tab).
   The call is the one the judgement tried as the account. The book (`../wallet/name-change-book.ts`) holds what the sheet shows, for that one
   transaction, while the wallet asks (including whether the change would end the name's other records, which the sheet says in a warning); the
   wallet's decoder checks it against the bytes. Not now is `declined`. The signed bytes are read back: the contract, the call, the chain and a value of zero
   must be what was asked, or the call is `unavailable` and nothing is sent.
6. The signed bytes are broadcast with `sendRawTransaction` of `ETH_NET_0_1`. A send known not to have gone is `unavailable`; one that may
   have (a timeout, an answer that cannot be read) goes on as `sent`, since its hash is known from the bytes.
7. The cached resolution of the name is dropped (`verifierNameForget`), and the receipt is asked for every few seconds until a few seconds
   before the call's time runs out. A receipt with status 0 is `failed`; status 1 and the name read again, at a block at or after the
   transaction's, holding the new value is `seen`, with the block and whether the client checked it; otherwise `sent`. The cache is dropped
   again once the name is seen.

## What stays out

No key and no server are held here: the signature is the wallet's, the broadcast is the person's Ethereum network code's, and the reads are
the built-in light client's (`createEthProvenRead`), which says whether it checked each. The wallet's sheet is the only way a change is
confirmed; nothing here signs without it, and a site never sees a key, a signature or a raw transaction. Text records, other record types,
registering and renewing, and the resolvers of other namespaces are not here.

## The report

`orivon://report` states how the changes ended as counts (`sent`, `seen`, `declined`, `not-manager`, `no-resolver`, `failed`, and the stages
that did not get as far: `invalid`, `unjudged`, `unreachable`, `wallet`, `stopped`), and what the judgement of the names found, as counts of
fixed words in groups: the registry that named the owner (`v1`, `v2`), whether the owner's entry is the name's own or an ancestor's, the shape
of the resolver's setter (`name`, `node`), whether a composite resolver handed the name over (`direct`, `mirrored`), whether the change would
end the name's other records (`inherited`, `unknown`), and why a name was not judged. A name, an address, a value, a transaction and a block
are in neither it nor the log lines each ending writes (`[names] record change: <outcome>`, `[names] record judged: ...`).
[`../diagnostics/name-change-hook.ts`](../diagnostics/name-change-hook.ts) is how the report reads it.

**Tied to Electron?** No. It takes the router's call, the reads, the book, the announcer's list and the clock as arguments, so a test hands
it fakes.

**What it depends on.** [`../../protocols/ens/`](../../protocols/ens/) (the contenthash encoding and the judgement of who may change a name),
[`../../wallet/eth/eth-signed.ts`](../../wallet/eth/eth-signed.ts) (the signed bytes read back), [`../wallet/name-change-book.ts`](../wallet/name-change-book.ts),
[`../standards/`](../standards/) (the router's call and the light client's proven read), [`../announce/`](../announce/) (the published list),
[`../diagnostics/name-change-hook.ts`](../diagnostics/name-change-hook.ts).

**What it must never import.** `electron`; a key, a seed or the keystore; anything that opens a connection of its own. Nothing here signs or
sends a transaction the person was not shown on the wallet's sheet.

**Owner stream.** `broker`.
