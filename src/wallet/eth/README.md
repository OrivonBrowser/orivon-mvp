# `src/wallet/eth/`: the Ethereum Crypto, its decoder, its address lists and its vectors

**What lives here.** Everything Ethereum that is not a key. `eth-crypto.ts` is the Crypto of `ETH_0_1` (`createEthCrypto`):
it turns `signMessage`, `signTypedData` and `signTransaction` into the payload an Account signs and the signature back into
what the site asked for, and fills a transaction's nonce, gas and fees through an injected read of the network.
`eth-decoder.ts` is the built-in decoder `eth-0-1` (`decodeEth`): the facts a person confirms, read from the payload bytes
with the readers of [`../sign-payloads/`](../sign-payloads/index.ts) (`eth.ts`, `eth-transaction.ts`, `eth-typed-data.ts`,
`eth-address.ts`), through `eth-calldata.ts` (the token functions), `eth-typed-facts.ts` (permits), `eth-siwe.ts` (EIP-4361),
`eth-known.ts` (networks, and a token by the pinned table below) and `eth-facts.ts` (the one-line form). An amount keeps every digit it has; a network fee, which is only a ceiling (gas times the fee cap), is written in three significant digits and rounded up, never below the whole part and never to nothing (`nativeFee`, `formatCeiling`). `tokens.ts` is the pinned token table: chain, contract, symbol, decimals and where each address came from, pure data with no imports. It is the only source of a token for the decoder, the payment planner and the executors; a token it does not list is shown as its address with raw base units, and nothing reads `symbol()` or `decimals()` from a chain. `eth-address-lists.ts` holds the three Address
lists. `eth-vectors.json` is the table of published and cross-checked values the code must reproduce, and `conformance.ts`
runs the module's behaviour vectors against any implementation of the Crypto. `eth-signed.ts` reads a signed transaction back (its id, chain, nonce, recipient, gas, fees, value and data), and `eth-token-calls.ts` holds the ERC-20 `transfer` and `balanceOf` calls, the Multicall3 batch and the check that a log is a transfer. `thorchain-calls.ts` holds the calls and events of THORChain's router: `depositWithExpiry`, the exact allowance a token deposit needs, and the `Deposit`, `TransferOut` and `TransferFailed` events, each told by its first topic. `uniswap-contracts.ts` pins Uniswap's router, its older router and its quoter per chain, with where each address was taken from, and `uniswap-calls.ts` writes the calls a swap makes (the quoter's, the Universal Router's `execute`, the allowances of a token and of Permit2) and reads their answers. `decoders/` holds the readers of the contracts a person signs a call to, registered in `eth-decoder.ts` (`ROUTER_READERS`): `universal-router.ts` reads a call to Uniswap's router and `universal-router-parse.ts` is its parser, and `thorchain-router.ts` reads a call to THORChain's router (the one router pinned for the chain, and its memo) as a deposit to THORChain. `plan-reading.ts` (`readEthPlan`) reads a series of unsigned transactions as one sheet's facts for `ETH_0_1.signTransactions`: the files, the number of transactions, the most gas and fee, the nonces, and the series as the browser's EthFS upload when every member is a call `decoders/ethfs.ts` reads. `eth-contenthash.ts` spells an ENS contenthash as the address it holds, hashes a name to its node and writes it in the DNS wire format (and tells a whole such name from bytes that merely start like one), with noble alone, for the reader of a resolver call in `decoders/ens-resolver.ts`. `abi-read.ts` reads a canonical function signature into types and decodes calldata against them in the layout an ABI encoder writes, and `explained-call.ts` (`explainCall`) checks one entry a Web3 Score provider lists for a function (its selector is the keccak-256 of its signature, its names, its sentence and its placeholders follow the format) and turns the calldata into the rows and the sentence the sheet shows, and `explained-draw.ts` (`drawCall`, `drawValue`) writes those values the way the request's own rows are written (an address short and "(you)" for the signing account, a number in decimal, a string as site text cut at 40, a long byte string by its ends, `bytes` and arrays by how much they hold) and lists at most twelve parameters. `decoders/name-calls.ts` reads a call to a contract a name-resolution integration declared, from a `NameCallContext` the wallet passes in `EthDecoderContext.nameCall` (see [`decoders/README.md`](decoders/README.md)). `code-shape.ts` (`codeShapeHash`) hashes the part of a contract's code that says which contract it is, the 45 bytes of an EIP-1167 minimal proxy or else the whole code, for the `evmcode` identifier a Web3 Score provider files a per-person copy under (`evmcodeFor`, in `src/trust/`). A reading of a call to a contract none of the readers here claimed carries its data (`unclaimed`, set in `eth-decoder.ts`), which is what a provider's explanation may be applied to. `chainlink.ts` is the one file here that reads
a price and signs nothing: the call a Chainlink feed takes (`latestRoundData()`), the two mainnet USD proxies with where each
is listed, and the checks (positive, complete, no older than two hours, not ahead of the clock) that turn the answer into a
price; [`src/main/network-nodes/`](../../main/network-nodes/README.md) makes the call through the person's Ethereum node.
`series-reading.ts` writes the totals of a series a site asked to send after one confirmation (steps, gas, amount, the most it can cost, nonces) from the unsigned bytes of every step, and the line for each condition a step carries; `series-verify.ts` checks that a prepared payload is exactly the step the site asked for and that signed bytes are that payload in canonical form, signed by the address the sheet named.

The checks that bound a name system's declaration of its contracts (`NameCallContract`, in [`src/contracts/`](../../contracts/index.ts)) are three
pure files. `claimed-selectors.ts` holds the functions no declaration may claim (`isClaimedSelector`: every function a reader here matches or
the wallet writes, the token, NFT and Permit2 functions, the forwarding and authority functions) and the contracts the browser pins on any
chain (`isPinnedContract`). `name-call-check.ts` (`checkNameCallContract`, `checkNameCallContracts`, `NAME_CALL_LIMITS`) refuses a declaration
by a fixed reason when it claims a held selector or a pinned contract, a contract another integration declared, a signature that is not
canonical, an argument with no part or a part its type cannot carry, a function that fits no shape or lacks the read its shape needs, a name
given as its hash, a namespace its integration does not serve, a chain with no node, or more than 4 contracts or 16 functions each. `code-walk.ts`
(`checkCode`, `hasDelegation`, `dispatches`) says whether the code the chain holds is the code the declaration describes: its hash, the
ERC-1967 slots, no `DELEGATECALL` or `CALLCODE` that can run in a plain contract, and each declared selector among its `PUSH4` operands.

**What it depends on.** [`../crypto.ts`](../crypto.ts), [`../account.ts`](../account.ts), [`../address-list.ts`](../address-list.ts),
the payload readers named above, `src/standards/conformance.ts` (for the adapter), `@noble/curves` and `@noble/hashes`, and
`viem` in `eth-crypto.ts`, to serialise a transaction, in `eth-signed.ts`, to parse one, and in `chainlink.ts`, `eth-token-calls.ts`, `thorchain-calls.ts` and `uniswap-calls.ts`, for the ABI of a call, and in `series-verify.ts`, to parse, serialise and recover the sender of a signed transaction. `name-call-check.ts` and `code-walk.ts` read the declaration's types from `src/contracts/` and import nothing else outside this folder but noble.

**What it must never import.** `electron`, `node:*`, anything in `src/main/`, `src/broker/` or `src/preload/`, the key layer
(`keys/`) from non-test code, or another coin's folder. `viem` is imported by no file outside this folder, and by no payload
reader: [`tests/eth-imports.test.ts`](tests/eth-imports.test.ts) reads every import. The decoder and the files it reaches
import nothing but the noble packages, because the main process loads it.

**Tied to Electron?** No: pure functions over bytes and plain data. `src/main/standards/builtin-decoders.ts` registers
`decodeEth` under `eth-0-1`.

**Owner stream.** `broker`, as for [`src/wallet/`](../README.md).

## Design notes

**A payload names its kind in its first byte.** `ethPayload(type, body)` puts 1 (a transaction), 2 (a personal message) or
3 (typed data) before the bytes. The decoder sees only the payload, and the Account receives the payload together with a
`payloadType`; a payload whose tag disagrees with its type is refused by both, so the facts shown and the digest signed always
describe the same bytes. The body is the unsigned transaction as EIP-155 or EIP-1559 serialises it, the raw message bytes, or
the UTF-8 text of the typed-data request.

**A router's memo is read, never believed.** `decoders/thorchain-router.ts` reads a call to the router pinned for the chain: the swap forms of the memo (`=`, `s`, `swap`) give the destination, the price limit, any affiliate and the expiry, and a limit of 0 is shown as no price protection. The memo is the page's text: its destination is a quoted row labelled "Memo destination", outside the shell's own labels, and the headline never repeats it. The vault the call names receives the deposit and nothing here can tell it from an address the page chose, so every deposit carries a warning saying nothing in the request shows it is a THORChain vault, and the vault is the reading's `spender`, which makes the screening rate it as it rates an approved address ("not rated" for one nobody judged). Any other memo shows its action and its quoted text and never reads as a swap to an address. The value of a deposit of the chain's own coin must equal its amount, and a token reads by the pinned table alone. A router not pinned for the chain is an unknown contract. The event reader in `thorchain-calls.ts` compares the first topic itself, because the ABI decoder is handed one event and does not.

**A call is explained only from bytes an encoder would have written.** `abi-read.ts` follows an offset only to the byte where the previous tail ended, so no two items share bytes, nothing trails the last item and each byte is read once, however an offset is chosen: a call built to make a decoder walk the same array through many offsets costs the same as an honest one, and costs nothing past the 16 KiB cap. Solidity's own decoder accepts offsets that overlap or run out of order, so a contract can read a call this one refuses; the refusal shows no words for the call, never wrong ones. An address, a bool, a number or a fixed byte string whose word has a bit the type cannot hold, a string that is not UTF-8 and padding that is not zero are refused for the same reason: another reader would take a different value from the same bytes. An array has at most 64 items, whether its length is fixed in the signature (which refuses a longer one) or read from the data, and the sentence a provider writes names only the kinds of param a sheet can draw (address, bool, number, fixed byte string, string).

**A name or a call a function makes is read by the same rule, and refused the same way.** `dns-name.ts` reads a `bytes` the provider marks `show: dns-name` as a dotted name only when it is the encoding ENS writes: labels of 1 to 63 bytes in at most 255, one ending zero with nothing after it, UTF-8 text, and no dot inside a label, because the dotted form could not tell `a.b` from two labels. The root name reads as the empty name and is drawn "(root)". The items of a `calls` parameter come out of `explainCall` as plain bytes and are decoded one level deep by the caller (`../../main/wallet/explained-sheet.ts`), never here: this folder explains one call and knows nothing of whose words an item's sentence is.

**A declaration is held to the browser's own tables, by what is computed.** `claimed-selectors.ts` keys every function by the keccak-256 selector of its canonical signature and every contract by its lower-case address, never by a function name or a label a declaration writes: `transfer(bytes32,address)` is a different function from `transfer(address,uint256)` and is taken, and a signature built to collide with `transfer` or `approve` (four bytes collide cheaply, and `many_msg_babbage(bytes1)` and `sign_szabo_bytecode(bytes16,uint128)` are two that exist) is refused for the selector it computes to. The readers here export the signatures they match (`KNOWN_CALL_SIGNATURES`, `SET_CONTENTHASH_SIGNATURES`, `DEPOSIT_SIGNATURES`, `ETHFS_CREATE_SIGNATURES`, the two `execute` selectors), and the set is built from those exports, so a reader that changes its table changes the set with it. A reader that is added later is held by a test that reads the wallet's source for every canonical signature, human-readable ABI line and bare selector it writes down, and one that reads all of `src/` for every address written in code: either fails until the new function or contract is in the set. A pinned address is refused on every chain, because Permit2, Multicall3 and EthFS are one address on many.

**The set is a floor.** No list of functions covers the power a person has at every contract, so the set names what is known and the rest rests on the closed forms: an argument has one of five parts and a type that part can carry (so a batch, a tuple or an array is never a part), a function fits one of eleven shapes, and the words are the browser's own. A forwarder whose arguments happen to fit a shape, such as `upgradeToAndCall(address,bytes)` read as a gift of a name to an account, is stopped by its selector alone; a function with another name and the same effect is stopped only by a provider's check of the contract, since a declaration's words read on the sheet only once a provider the person uses has checked it. The tests hold both: the selector refusal is shown on a signature that fits a shape in every other way, and the type refusal on forwarders the set does not name.

**A declaration is untrusted JSON, so every field is tested and an unknown key refuses.** `name-call-check.ts` does not lean on the types it was written against: a field of the wrong type, a role or shape the browser does not have, an own key called `__proto__` and a key a later version might add are each a fixed refusal, and any error refuses (`malformed`). A refusal names a reason, the place of the function it is about and, for a contract another integration declared, that integration's id, and never text from the declaration. An address and a hash in any but lower case are refused as well: one contract written two ways would be two declarations and two hashes.

**The code is walked as the machine lines it up, and only what can run is read.** `code-walk.ts` skips the data of every PUSH and looks only at an instruction that can run: the first one, a `JUMPDEST` (the only place a jump lands) and what follows one that can run and does not end execution. What a compiler leaves after its code (strings it copies out of the code, the CBOR metadata trailer, whose 34 hash bytes would otherwise hold a `DELEGATECALL` byte about one time in four) can then never run and is skipped, and a contract that hides a call there is read as code the moment the region holds a `JUMPDEST` or something falls into it. The trailer is not parsed: recognising its shape would let a contract dress code as one. An honest contract with a `JUMPDEST` byte in such data may be refused, which fails closed. Selectors are read only from a `PUSH4` that can run; a selector with a leading zero byte that a compiler pushed shorter is refused as absent. The implementation of a proxy is not searched for `DELEGATECALL`, since an upgradeable implementation holds one to upgrade itself; its upgrade functions are held in the set, and its code is pinned by hash. A node that answered nothing for a fact is `unread`, never `match`, and a fact that is wrong is a mismatch even when others were not read.

**The facts are the payload's, never the Crypto's.** `prepare` returns `{ ok, request, carry }` and nothing more. The decoder
runs over `request.payload` with the same readers the Account hashes with, so what the person is shown is what is signed:
a field the reader does not parse is a field the digest does not cover, and a payload with a field it cannot parse is refused
by both.

**The readers are strict.** RLP is read in its canonical form only (no leading zeros, no long form for a short length), and a
transaction of type 1, 3 or 4, a legacy transaction without a chain id and a fee cap below the tip are refused. The typed-data
reader refuses a domain with a key its type does not declare, a declared field the message lacks, an alias type such as `uint`,
a lone surrogate, a number a double cannot hold, and more than 20 000 values or 24 levels. Each is a request whose digest another
wallet could compute differently.

**The reply is 65 bytes.** An Account answers r, s and a recovery bit of 0 or 1; `finish` also takes 64 bytes (the recovery bit
is found by trying both) or a recovery byte of 27 or 28, and refuses a high s, so a signature has one spelling. A message or
typed-data signature leaves as r, s and 27 or 28, the form every wallet library reads; a transaction leaves serialised and
signed. `finish` checks that the signature recovers to the address the request was prepared for.

**viem serialises; nothing that signs imports it.** The signer process holds a seed, so its import graph is kept small:
`sign-payloads/eth*.ts` use `@noble/*` and each other. `eth-crypto.ts` runs in the main process and uses viem's
`serializeTransaction` for the unsigned and the signed form, which the vectors cross-check against a second implementation.

**An unlimited approval is one at or above 2^128.** No ordinary token's supply reaches that many units, and an allowance that large
is the same as none for the person, so a site cannot dodge the flag by asking for `2^256 - 1` less one: `type(int256).max` and
`2^200` read as "no limit". A false positive errs toward the warning. Permit2's amounts are 160 bits and use the same threshold.
A Permit2 allowance also has its own end date (`expiration`), shown apart from the date the signature stops being good.

**Unknown is said, not guessed.** A call is named only when its data is exactly the selector and one 32-byte word per
argument of a function in the table, and an address word has no bits above 160. Any other data reads as "Contract call
(unknown function 0x...)". A token the table does not know shows its amount in the smallest unit, with a warning. ERC-20 and
ERC-721 share the selectors of `transferFrom` and `approve`, so at a contract the table does not know the one warning says
the amount is in the smallest unit or, if it is an NFT collection, the number of the token the call moves or hands over (the number is not repeated, so the security rows stay on the line); a `transferFrom` there is rated severe. An approval of a pinned token is rated by its spender alone, as typed data is.

**Text from a request is never shown raw.** A control or format character, a line or paragraph separator, a character that draws as
nothing or as a blank (the default-ignorable ones, among them the variation selectors and the Hangul fillers, the Braille blank, and private-use
and unassigned code points; the one list is `../../standards/decoders/hidden-characters.ts`, which the Nostr and Bitcoin decoders and the confirmation sheet's cleaning read too), a quote and a bar are spelled out or escaped (`\u{a}`, `\u{202e}`, `\u{3164}`, `\"`, `\|`), and every value is cut to a
length, so a message cannot fake a row, a warning or the browser's own line, or pad itself out of sight. White space is not spelled: the sheet
draws a run of it as one space. The registry refuses a line over 500 characters or with such a character, and the decoder keeps
to both, except for a sign-in.

**A sign-in shows every part of what it signs, whole.** `eth-siwe.ts` writes a row for the site, the account, the network, the URI the
signature is for, the expiry, the time it becomes valid, the request id, the statement and each resource (one to a row, numbered when there are several), and the
sheet draws them in the request's own box, where a long statement wraps and the rows scroll under the headline and the pill. Every part
is shown whole: its bound (`SIGN_IN_BOUNDS`) is `MAX_DRAWN`, five characters for each byte of the longest message a wallet signs
(`MAX_MESSAGE_BYTES`), so no message it accepts reaches it, and a sign-in is a fact-by-fact reading whose line may run to `MAX_SIGN_IN_LINE`,
which the registry takes for `eth-0-1` alone. A byte draws as five characters at the most (a tab or a carriage return, the only controls a
readable sign-in may hold). A part past the bound (only a caller that skipped the message cap sends one) is cut with the cut
shown, the sheet says part of it is too long to show in full, and the request is rated Severe. A statement longer than `LONG_STATEMENT` (500)
characters as the sheet draws them (a spelled character counts as its spelling, a run of white space as one space) gets a chip that names its
length and asks to read it to the end, and `sign-screening.ts` rates the sign-in High, so Sign takes two presses: the length is the way to push
the clause that matters out of sight, and no cue that depends on glyphs would show it. The nonce, issue time and version are not
listed: they say nothing a person decides on. A URI that is on no site the message names (another host or port, anything but an
http or https address with `//` after the scheme, or one that carries white space or a backslash, which a browser and a server read as two
hosts) draws a warning, and `sign-screening.ts` rates it High as it does a message written for another site, from the same test
(`signInUriIsOnDomain`); an address on the asking host in another scheme than the site's is rated High with a warning of its own.

**The network is read at most six times, and never trusted for the chain.** `prepare` reads the chain, then the nonce, the gas
estimate and the fees as the page left them open. A page naming another chain than the browser's is refused rather than signed
for a network the person was not shown. Gas is capped at 30 000 000.

**A tip the page leaves out is what an ordinary transaction paid lately, never less than the node suggests.** A node's `eth_maxPriorityFeePerGas` is the lowest tip that
gets a transaction into a block, and a pool that is full takes no transaction that pays less than the ones it already holds, so a transaction at that tip can be signed,
shown and refused after it. `prepare` reads `feeHistory` for the last ten blocks at the 50th percentile and takes the median of the rewards, which is the tip when it is
more than the node's suggestion. A network that gives no fee history, or the rewards of fewer than five blocks, leaves the suggestion standing. A tip the page names is kept,
and with it no fee history is read; a cap the page names is kept, and the tip is held under it down to the node's suggestion. The cap the page leaves out is twice the base fee
and the tip, so the fee the sheet shows (the gas at the cap) follows the tip.

**A call to Uniswap's router is read command by command, and what it cannot read it says.** The Universal Router runs a string of commands, so a headline
that read only the first would hide the rest: `decoders/universal-router.ts` reads every command (its type is the byte's low six bits, the top bit is the
allow-revert flag and is shown) and names every address that is paid, so a swap that reads "for 1,500 USDC" cannot also sweep, transfer or pay a share to
someone the sheet did not name. A recipient that is not the signer is written into the headline. The parser takes only the canonical encoding (offsets,
zero padding and length exact), because a lax reader and the contract would otherwise read two different calls from one set of bytes. A call to a pinned
router that has no steps, an unknown command, a reserved bit, more than twelve commands or an encoding the parser will not read is rated severe (the
black-on-red sheet) whatever its kind, as is an unlimited approval, and so is Ether sent with the call that no step that cannot be skipped wraps or pays out (a sweep, a
whole-balance transfer or a payout of every share empties the router; a partial transfer, however small, takes only its own amount), because what stays in the router
is there for anyone to sweep; a router that is not pinned is no router and reads as an unknown contract call. The
slippage a swap allows is not in the calldata and is not claimed: it is the input amount the sheet shows ("up to"), which the router enforces.

**The vectors are frozen and say where each came from.** A row that names a specification, documentation page or test file
holds the value published there. A row that names viem was computed once by viem and is recomputed by
[`scripts/vectors/eth-vectors.mjs`](../../../scripts/vectors/eth-vectors.mjs), which imports nothing but `node:*` and the
Keccak of its folder. `conformance.ts` signs the module's vectors with the key of the Keccak-256 of the text "cow", which the
libraries publish for this purpose, and answers the chain and nothing else; a Crypto that needs more fails its vector.
