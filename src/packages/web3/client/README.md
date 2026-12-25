# `src/packages/web3/client/`: a web3:// client, as pure code

**What lives here.** A client for `web3://` addresses (ERC-6860) on Ethereum mainnet: the URL grammar and percent-decoding,
the three resolve modes (manual, auto, and resource-request of ERC-5219 and ERC-6944), the chunks of ERC-7617, the
Content-Encoding of ERC-7618 (passed on, never undone), the ABI codec, media types, every limit and the closed list of
errors, and the files a FlatDirectory keeps in EthStorage, read through an interface it is handed and checked against Ethereum
([`ethstorage/`](ethstorage/README.md)). It reaches Ethereum only through the two interfaces it is handed and makes the three operations a protocol row
answers: `canonical` (the one spelling of a name), `mount` (what one page load reads: a contract, a block, a mode) and
`read` (a slice of what a path and query come to, by offset). A row's page puts its own `Web3Chain` and `Web3Names` under it.

| File | What it does |
|---|---|
| [`client.ts`](client.ts) | `createWeb3Client({ chain, names })`: `canonical`, `mount`, `read` |
| [`chain.ts`](chain.ts), [`names.ts`](names.ts) | The two interfaces it is handed: `Web3Chain` (a block, the code at an address, a call, each at a block) and `Web3Names` (the records of one name, in any namespace) |
| [`host.ts`](host.ts), [`url.ts`](url.ts), [`canonical.ts`](canonical.ts), [`percent.ts`](percent.ts) | The address: host, chain, path, query; references resolved against it; the one canonical spelling |
| [`mode.ts`](mode.ts), [`manual.ts`](manual.ts), [`auto.ts`](auto.ts), [`auto-args.ts`](auto-args.ts), [`resource.ts`](resource.ts) | The resolve mode and each mode's request and answer |
| [`read.ts`](read.ts), [`answer.ts`](answer.ts), [`chunks.ts`](chunks.ts), [`headers.ts`](headers.ts), [`encoding.ts`](encoding.ts) | One read into an `Answer`: status, headers, size, and slices of the body, followed through its chunks |
| [`mount.ts`](mount.ts), [`memo.ts`](memo.ts), [`shared-work.ts`](shared-work.ts), [`budget.ts`](budget.ts), [`reader.ts`](reader.ts) | What a mount keeps, work shared by the readers that wait for it and the chain it goes through while one waits, the one byte budget over the mounts of a client, and the pinned view of the chain |
| [`abi.ts`](abi.ts), [`abi-decode.ts`](abi-decode.ts), [`eth-address.ts`](eth-address.ts), [`bytes.ts`](bytes.ts), [`mime.ts`](mime.ts) | ABI types, encoding and decoding with the budget below; EIP-55; hex and UTF-8; media types and a sniff |
| [`limits.ts`](limits.ts), [`errors.ts`](errors.ts), [`words.ts`](words.ts) | Every bound; the twelve error codes; the words a failure is shown in and the problem a mount reports |
| [`ethstorage/`](ethstorage/README.md) | A file kept in EthStorage's blob storage: what Ethereum holds of it, each piece fetched through an injected `fetch` and checked against the hash Ethereum holds |

**Not tied to Electron.** Durable. It is functions over two injected interfaces, and it runs in a page.

**What it depends on.** `@noble/hashes` (keccak-256, SHA-256, hex) and the standard library of a browser page. `ethstorage/kzg-commit.ts`
alone imports `micro-eth-signer` and `@paulmillr/trusted-setups`, and only a worker script loads it. Nothing else. A test
may import [`../../../standards/`](../../../standards/) to run a scheme file against it.

**What it must never import.** `electron`, `src/main/`, the package's own `integration/` and `main/`, any `node:*` module, another protocol's folder, and anything that
reaches a network. What it reads it is handed, so it can run under a built-in row and under an installed one with no
difference.

**Owner stream.** `ens-ipfs`.

## Design notes

**Only the host name is ever looked up, and no lookup is followed offchain.** A name in a path argument, or in the next-chunk
address of a body, would be a request to the servers of a resolver a page chose, with text the page chose in it. So an
argument that is not an address is refused (`name-argument`), and a next-chunk address may name an address, or the name of
the mount itself, which is the contract already read. The host's own name goes through `Web3Names`, and a resolver that asks
for an offchain lookup ends the mount (`ChainError('offchain')` becomes `reverted`, `offchainLookup`). `Web3Chain` has no way
to ask for one: a call that reverts with `OffchainLookup` is an answer like any revert, and its servers are only named in the
error's facts.

**A limit is checked before the work it bounds.** `LIMITS` is the one table. A path and a query are measured before a call, a
URL before it is scanned, calldata before it is sent, a return before it is decoded, a type's text before it is parsed (and its
depth before it recurses), a list of `returns` before it is split, the JSON a `returns=` answer comes to before it is kept (a return of
control characters is six times as long once escaped, so it is refused past `LIMITS.jsonBytes`), and a chain of chunks before the next chunk is
asked for.

**The ABI decoder pays per word.** A decode starts with a budget of the answer's words and a little more; every value costs one,
and a `bytes` or `string` costs the words of its length, charged before it is copied. Offsets that overlap therefore cannot
produce more than the answer pays for, and a fixed array whose head cannot fit what is left of the answer is refused before it
is read, so a type such as `string[65536][65536]` allocates nothing.

**Manual mode takes an answer that is not ABI `bytes` as the page.** ERC-4804 left what a manual-mode contract returns open, and a Solidity
`fallback` sends its return data raw, so a contract whose `fallback` does `return bytes("...")` answers the text itself. An answer that
parses as `bytes` is read as one, any other is the page as it came, and an empty one is still a `bad-answer`. Auto mode is the strict read
ERC-4804 defines, and keeps refusing what is not ABI `bytes`.

**A link cannot make a method's answer a page of the site.** In auto mode every public view method is an address, and its arguments and media type come from the link, so the
body may be anyone's words. An answer of a type that could run them (markup, `+xml` of any kind, or any type not known to run nothing) carries `content-security-policy: sandbox` without
`allow-same-origin`: it shows and runs with an opaque origin, which holds none of the site's storage and which the browser allows no capability. The root (`/`) is the
contract's own page and is served as it is, unless the link names a type that could run its bytes and that they do not say themselves.

**A body in chunks has no size.** The first answer's status and headers are the page's; later chunks add bytes and their own
next address, nothing else. A body is only measured by walking it, so `read` answers `size: null` for one and `end` says when the
last chunk is reached. `ChunkedBody` remembers where each chunk starts, walks only as far as a slice needs, serialises slices,
keeps the first body and a window of recent ones, and reads a chunk that fell out of the window again, comparing its next
address and a digest of its bytes with what it first said: a node that changes its answer between two reads is a `bad-answer`
(`chunk-changed`), not a page with two versions in it. The body keeps bytes and positions and never a way to read: every slice brings
the request of the call that asked for it and the signal that ends the slice, so each chunk is asked for through that call's own chain, on its
deadline, and no chunk is asked for once the call is gone.

**The client sets no header of its own and drops two.** A contract's headers are served as it wrote them, lower-cased, the last
of a name winning, at most 32 and printable ASCII. `content-length` is dropped because the host knows the bytes it serves, and
`web3-next-chunk` because it belongs to the walk. A type is guessed from the first bytes only when the contract declared none and
the body is not encoded.

**A content encoding is checked, not undone.** The browser's own network service undoes `gzip`, `deflate`, `br` and `zstd`, so
the client serves the bytes as they came and the header beside them, and refuses a name a browser does not undo
(`unsupported-encoding`). A body that inflates a thousand-fold costs the client its compressed size.

**Shared work lasts as long as some caller waits for it, and `LIMITS.workGraceMs` after.** A read's answer is kept by path and query and
joined by every read that asks for it while it is under way, and a failure is forgotten so the next read asks again. A caller's signal only
stops that caller waiting, so a second reader of the same page does not lose the answer the first gave up on. The work has no call of its own:
[`shared-work.ts`](shared-work.ts) sends each request it makes through the chain of the newest reader that waits for it now (and sends it again
through the next reader when the one that carried it left and the request failed), and each piece of a file in EthStorage is asked for only while
some reader waits. When the last reader leaves, the work is parked for `LIMITS.workGraceMs`: it sends nothing, and keeps the pieces it already
checked, so a read that comes in that time continues it under its own call and a retry of a file whose first read hit its deadline does not fetch
or check a piece twice. When the time passes with no reader, or the mount ends (`mount.close()`), the work is told to stop, so a file that
EthStorage's server is still being asked for, or a hash Ethereum is still being asked for, is not fetched for nobody. A mount parks at most
`LIMITS.parkedWorks` works, each holding at most the pieces of one file, and the one parked longest ago is stopped for the next.

**What the mounts of a client keep is one budget.** `LIMITS.keptBytes` is counted over the answers and the contracts a body's chunks name
that every mount of the client holds, each for its bytes, its key and `LIMITS.entryBytes` for the objects around them, and the entry used
longest ago goes first, whichever mount holds it. A mount keeps to `LIMITS.cacheBytes` besides, met before the entry is added to the budget the
mounts share. What goes is only what a mount kept: a read of it asks Ethereum again and is answered, so a page open for a long time never loses
its mount to the memory other pages used. Closing a mount gives its bytes back.

**An answer in chunks gives its bytes up before its places.** An answer counts what it holds now, which `ChunkedBody` reports: the bytes of the
chunks it keeps and `LIMITS.positionBytes` with the strings of each place it knows (where a chunk starts, the next chunk's address and its digest).
When the budget is over, entries used longest ago are first asked to give up their bytes and keep their places, then entries that still hold bytes are
dropped, and last the ones down to their places. A slice that follows asks Ethereum for one chunk, not for every chunk before it: the first chunk is
read again as the answer began and refused (`chunk-changed`) if the node now says it otherwise. So pages of other mounts that read a lot cost an
answer in chunks its bytes, never its walk. An answer whose places alone do not fit the budget is dropped whole. There is no share per partition: the
budget is one, and an entry that holds a long list of places can still push another's places out once every entry is down to places.

**A name that keeps its files in EthStorage mounts as the directory it names.** A record that says `es-m:` and an address is a contract on
Ethereum like any other; what differs is its files, which a node cannot read (see [`ethstorage/README.md`](ethstorage/README.md)). The
client takes the pieces from an `EthStorage` it is handed, and a page that hands it none, or one that is off, answers `ethstorage-off`.

**The identity of a mount names the contract and the block.** `eip155:1:<address>@<block>`: the block is fixed once, every call
of the mount goes to it, and a page of one mount never mixes two states of a contract. The identity is what a score provider
files and what the page's ETag is made from, beside the row that served it.

**The client knows nothing of how it is shipped.** No field, option or answer says whether it runs built in or installed, or
what level a page it serves deserves; an answer carries bytes and facts about the read, and what to make of them is decided where
they are served.
