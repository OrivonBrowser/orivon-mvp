# Design notes: the Ethereum Crypto

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**A transaction's gas limit is its estimate and a half more, because an estimate is a figure for one block's state and a limit must also cover what changes before the transaction is mined, and some node's estimate is only the gas a run used, which does not cover what each call hands on.** [`gas-margin.ts`](gas-margin.ts) is the rule of MetaMask's transaction controller (`addGasBuffer` in `utils/gas.ts`, with `DEFAULT_GAS_MULTIPLIER` 1.5 and `MAX_GAS_BLOCK_PERCENT` 90): the padded value while it stays under nine tenths of the latest block's gas limit, else that share, and an estimate already above the share unchanged. Helios's own estimate (`estimate_gas`, `core/src/client/node.rs`) is `tx_gas_used` of one run with no gas limit, which is what the transaction used, and not the least limit it succeeds at, which is what a full node searches for; the verifier host searches for it on top of Helios (`src/protocols/verifier-host/DESIGN.md`), so the estimate a page or the wallet is given is that least limit, and the margin stays for the state that moves and for a node of the person's own that gives the gas of a run. A call that calls another contract needs more than it uses, since each call passes on at most 63/64 of the gas left (EIP-150) and a frame needs its callee's gas times 64/63. Measured on mainnet for `setName(address,string)` on the reverse registrar: a run with no limit used 36,104 gas, which is Helios's own estimate, and a transaction signed with that limit ran out of gas inside the call (the call got 10,292 of the 10,409 it needs) and was mined, reverted, with its fee paid; the least limit that succeeds is 36,223 and a full node's estimate is 36,466. For the profile multicall of the ENS app, five delegate calls deep: 153,397 used and Helios's estimate, 157,538 the least that succeeds, 158,168 a full node's. No refund was involved in either (the refund counter of a trace of each stays 0), and warm and cold access cost the same in a run with no limit as in the transaction. A margin of a half covers the 63/64 rule at any depth a call reaches in practice ((64/63)^d stays under 1.5 for d up to 25), and what a person pays is the gas used, never the unused part of the limit; the sheet shows the most it can cost, which is that limit times the fee cap.

The per-transaction cap of 2^24 (EIP-7825, from Osaka) bounds the margin too, since no node takes a transaction past it; a block that gives no gas limit leaves it as the only bound; a limit the page names is kept as named; a series a site sends (`src/packages/wallet/eth/many.ts`) gives each step it names no gas for the same rule. Orivon Pay's executors keep their own margin of a quarter, which they apply to the same estimate.

**viem serialises; nothing that signs imports it.** The signer process holds a seed, so its import graph is kept small:
`sign-payloads/eth*.ts` use `@noble/*` and each other. The package's Crypto (`packages/wallet/eth/crypto.ts`) runs in the package's page and uses viem's
`serializeTransaction` for the unsigned and the signed form, which the vectors cross-check against a second implementation.

**A payload names its kind in its first byte.** `ethPayload(type, body)` puts 1 (a transaction), 2 (a personal message) or
3 (typed data) before the bytes. The decoder sees only the payload, and the Account receives the payload together with a
`payloadType`; a payload whose tag disagrees with its type is refused by both, so the facts shown and the digest signed always
describe the same bytes. The body is the unsigned transaction as EIP-155 or EIP-1559 serialises it, the raw message bytes, or
the UTF-8 text of the typed-data request.

**A router's memo is read, never believed.** `decoders/thorchain-router.ts` reads a call to the router pinned for the chain: the swap forms of the memo (`=`, `s`, `swap`) give the destination, the price limit, any affiliate and the expiry, and a limit of 0 is shown as no price protection. The memo is the page's text: its destination is a quoted row labelled "Memo destination", outside the shell's own labels, and the headline never repeats it. The vault the call names receives the deposit and nothing here can tell it from an address the page chose, so every deposit carries a warning saying nothing in the request shows it is a THORChain vault, and the vault is the reading's `spender`, which makes the screening rate it as it rates an approved address ("not rated" for one nobody judged). Any other memo shows its action and its quoted text and never reads as a swap to an address. The value of a deposit of the chain's own coin must equal its amount, and a token reads by the pinned table alone. A router not pinned for the chain is an unknown contract. The event reader in `thorchain-calls.ts` compares the first topic itself, because the ABI decoder is handed one event and does not.

**A call is explained only from bytes an encoder would have written.** `abi-read.ts` follows an offset only to the byte where the previous tail ended, so no two items share bytes, nothing trails the last item and each byte is read once, however an offset is chosen: a call built to make a decoder walk the same array through many offsets costs the same as an honest one, and costs nothing past the 16 KiB cap. Solidity's own decoder accepts offsets that overlap or run out of order, so a contract can read a call this one refuses; the refusal shows no words for the call, never wrong ones. An address, a bool, a number or a fixed byte string whose word has a bit the type cannot hold, a string that is not UTF-8 and padding that is not zero are refused for the same reason: another reader would take a different value from the same bytes. An array has at most 64 items, whether its length is fixed in the signature (which refuses a longer one) or read from the data, and the sentence a provider writes names only the kinds of param a sheet can draw (address, bool, number, fixed byte string, string).

**A name or a call a function makes is read by the same rule, and refused the same way.** `dns-name.ts` reads a `bytes` the provider marks `show: dns-name` as a dotted name only when it is the encoding ENS writes: labels of 1 to 63 bytes in at most 255, one ending zero with nothing after it, UTF-8 text, and no dot inside a label, because the dotted form could not tell `a.b` from two labels. The root name reads as the empty name and is drawn "(root)". The items of a `calls` parameter come out of the Crypto's explainer as plain bytes and are decoded one level deep by its caller, never here.

**A declaration is held to the browser's own tables, by what is computed.** `claimed-selectors.ts` keys every function by the keccak-256 selector of its canonical signature and every contract by its lower-case address, never by a function name or a label a declaration writes: `transfer(bytes32,address)` is a different function from `transfer(address,uint256)` and is taken, and a signature built to collide with `transfer` or `approve` (four bytes collide cheaply, and `many_msg_babbage(bytes1)` and `sign_szabo_bytecode(bytes16,uint128)` are two that exist) is refused for the selector it computes to. The readers here export the signatures they match (`KNOWN_CALL_SIGNATURES`, `SET_CONTENTHASH_SIGNATURES`, `DEPOSIT_SIGNATURES`, `ETHFS_CREATE_SIGNATURES`, the two `execute` selectors), and the set is built from those exports, so a reader that changes its table changes the set with it. A reader that is added later is held by a test that reads the wallet's source for every canonical signature, human-readable ABI line and bare selector it writes down, and one that reads all of `src/` for every address written in code: either fails until the new function or contract is in the set. A pinned address is refused on every chain, because Permit2, Multicall3 and EthFS are one address on many.

**The set is a floor.** No list of functions covers the power a person has at every contract, so the set names what is known and the rest rests on the closed forms: an argument has one of five parts and a type that part can carry (so a batch, a tuple or an array is never a part), a function fits one of eleven shapes, and the words are the browser's own. A forwarder whose arguments happen to fit a shape, such as `upgradeToAndCall(address,bytes)` read as a gift of a name to an account, is stopped by its selector alone; a function with another name and the same effect is stopped only by a provider's check of the contract, since a declaration's words read on the sheet only once a provider the person uses has checked it. The tests hold both: the selector refusal is shown on a signature that fits a shape in every other way, and the type refusal on forwarders the set does not name.

**The facts are the payload's, never the Crypto's.** `prepare` returns `{ ok, request, carry }` and nothing more. The decoder
runs over `request.payload` with the same readers the Account hashes with, so what the person is shown is what is signed:
a field the reader does not parse is a field the digest does not cover, and a payload with a field it cannot parse is refused
by both.

**The readers are strict.** RLP is read in its canonical form only (no leading zeros, no long form for a short length), and a
transaction of type 1, 3 or 4, a legacy transaction without a chain id and a fee cap below the tip are refused. The typed-data
reader refuses a domain with a key its type does not declare, a declared field the message lacks, an alias type such as `uint`,
a lone surrogate, a number a double cannot hold, and more than 20 000 values or 24 levels. Each is a request whose digest another
wallet could compute differently.

**The reply is 65 bytes.** An Account answers r, s and a recovery bit of 0 or 1; `finish` also takes 64 bytes or a recovery byte of 27 or 28, and refuses a high s, so a signature has one spelling. A message or
typed-data signature leaves as r, s and 27 or 28, the form every wallet library reads; a transaction leaves serialised and
signed. `finish` checks that the signature recovers to the address the request was prepared for.

**An unlimited approval is one at or above 2^96 - 1**, the largest amount a token of 96-bit balances holds, and for a pinned token at or above a trillion whole
tokens where that is lower: an allowance that large is the same as none for the person, so a site cannot dodge the flag by asking for `2^256 - 1` less one, or for a
number far above any supply. A false positive errs toward the warning. Permit2's amounts are 160 bits and use the same threshold.
A Permit2 allowance also has its own end date (`expiration`), shown apart from the date the signature stops being good.

**The sheet is built from the reading, row by row.** `packages/wallet/eth/facts.ts` takes the headline, rows and cautions of the reading itself, never the one-line form, so no row is dropped to fit a length. A list a request can make long is shown whole up to a bound the sheet's 80 rows hold (30 tokens of a permit), and past it the sheet says how many are not shown and the request is rated Severe.

**Unknown is said, not guessed, and what a contract would run is not called unknown.** A call is named when its data holds the selector and one 32-byte word per
argument of a function in the table. A contract ignores bytes past the arguments, and older token contracts ignore stray bits in an address or a flag and read words
that are left out as zeros, so those calls read as what the contract would do, with a caution that says what else is there (a stray bit or a word left out, which no
encoder writes, is rated Severe). Permit2 refuses both, so such a call to it is unknown. A selector alone, and any other function, reads as "Contract call (unknown function 0x...)". A token the table does not know shows its amount in the smallest unit, with a warning. ERC-20 and
ERC-721 share the selectors of `transferFrom` and `approve`, so at a contract the table does not know the one warning says
the amount is in the smallest unit or, if it is an NFT collection, the number of the token the call moves or hands over (the number is not repeated, so the security rows stay on the line); a `transferFrom` there is rated severe. An approval of a pinned token is rated by its spender alone, as typed data is.

**Text from a request is never shown raw.** A control or format character, a line or paragraph separator, a character that draws as
nothing or as a blank (the default-ignorable ones, among them the variation selectors and the Hangul fillers, the Braille blank, and private-use
and unassigned code points; the one list is `../../../standards/decoders/hidden-characters.ts`, which the Nostr and Bitcoin decoders and the confirmation sheet's cleaning read too), a quote and a bar are spelled out or escaped (`\u{a}`, `\u{202e}`, `\u{3164}`, `\"`, `\|`), and every value of a call or a permit is
cut to a length, so none can fake a row, a warning or the browser's own line, or pad another out of sight. A message is the other way round: it is what is signed, so it is drawn whole, spelled out and scrolling, and past
`LONG_TEXT` (500) drawn characters the sheet names its length and the request is rated High. White space is not spelled: the sheet
draws a run of it as one space. A typed-data string or `bytes` value past its row says how long it is, and the sheet warns that part of the signed text is not shown; a fixed `bytesN` value is drawn whole. The registry refuses a line over 500 characters or with such a character, and the decoder keeps
to both, except for a sign-in and a long message.

**A message that opens as a sign-in is treated as one even when it is not.** A site's verifier reads more forms than `parseSignIn` accepts, so a first line of the form `<domain> wants you to sign in with your Ethereum account:` makes the message show the domain, say that it does not follow the format, be rated High and be compared with the asking site. The parser takes any fraction of a second and any nonce of eight characters or more.

**A sign-in shows every part of what it signs, whole.** `eth-siwe.ts` writes a row for the site, the account, the network, the URI the
signature is for, the expiry, the time it becomes valid, the request id, the statement and each resource (one to a row, numbered when there are several), and the
sheet draws them in the request's own box, where a long statement wraps and the rows scroll under the headline and the pill. Every part
is shown whole: its bound (`SIGN_IN_BOUNDS`) is `MAX_DRAWN`, five characters for each byte of the longest message a wallet signs
(`MAX_MESSAGE_BYTES`), so no message it accepts reaches it, and a sign-in is a fact-by-fact reading whose line may run to `MAX_SIGN_IN_LINE`,
which the registry takes for `eth-0-1` alone. A byte draws as five characters at the most (a tab or a carriage return, the only controls a
readable sign-in may hold). A part past the bound (only a caller that skipped the message cap sends one) is cut with the cut
shown, the sheet says part of it is too long to show in full, and the request is rated Severe. A statement longer than `LONG_STATEMENT` (500)
characters as the sheet draws them (a spelled character counts as its spelling, a run of white space as one space) gets a chip that names its
length and asks to read it to the end, and the Crypto rates the sign-in High, so Sign takes two presses: the length is the way to push
the clause that matters out of sight, and no cue that depends on glyphs would show it. The nonce, issue time and version are not
listed: they say nothing a person decides on. A URI that is on no site the message names (another host or port, anything but an
http or https address with `//` after the scheme, or one that carries white space or a backslash, which a browser and a server read as two
hosts) draws a warning, and the Crypto rates it High as it does a message written for another site, from the same test
(`signInUriIsOnDomain`); an address on the asking host in another scheme than the site's is rated High with a warning of its own.

**The network is read at most six times, and never trusted for the chain.** `prepare` reads the chain, nonce, gas estimate,
latest block and the fees the page left open (a tip left out is the recent median, a gas limit left out the estimate and a half
more: `gas-margin.ts`). Another chain than the browser's is refused; gas is capped at 30 000 000.

**A call to Uniswap's router is read command by command, and what it cannot read it says.** The Universal Router runs a string of commands, so a headline
that read only the first would hide the rest: `decoders/universal-router.ts` reads every command (its type is the byte's low six bits, the top bit is the
allow-revert flag and is shown) and names every address that is paid, so a swap that reads "for 1,500 USDC" cannot also sweep, transfer or pay a share to
someone the sheet did not name. A recipient that is not the signer is written into the headline. The parser takes only the canonical encoding (offsets,
zero padding and length exact), because a lax reader and the contract would otherwise read two different calls from one set of bytes. A call to a pinned
router that has no steps, an unknown command, a reserved bit, more than twelve commands or an encoding the parser will not read is rated severe (the
black-on-red sheet) whatever its kind, as is an unlimited approval, and so is anything a step leaves in the router that no later step that cannot be skipped takes out,
because what stays there is there for anyone to sweep. That holds for the coin sent with the call (as the coin or wrapped), for what a swap bought and for what was pulled from
the person: a sweep, a whole-balance transfer, a payout of every share, an unwrap (of WETH) or a swap the router pays with all of it empties a token, each only to a recipient outside
the router, and a fixed amount takes only its own. A swap the person pays whose amount is the router's whole-balance marker, or whose limit is that large, takes an amount the
request does not fix, and is rated severe too; a router that is not pinned is no router and reads as an unknown contract call. The
slippage a swap allows is not in the calldata and is not claimed: it is the input amount the sheet shows ("up to"), which the router enforces.

**The vectors are frozen and say where each came from.** A row that names a specification, documentation page or test file
holds the value published there. A row that names viem was computed once by viem and is recomputed by
[`scripts/guards/vectors/eth-vectors.mjs`](../../../../scripts/guards/vectors/eth-vectors.mjs), which imports nothing but `node:*` and the
Keccak of its folder. `conformance.ts` signs the module's vectors with the key of the Keccak-256 of the text "cow", which the
libraries publish for this purpose, and answers the chain and nothing else; a Crypto that needs more fails its vector.
