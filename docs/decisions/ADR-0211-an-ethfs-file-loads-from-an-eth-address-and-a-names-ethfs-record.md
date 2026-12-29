# ADR-0211: An EthFS file loads from an `eth://` address and from a name's EthFS record

- **Status:** accepted
- **Date:** 2026-11-05
- **Type:** product / architecture
- **Decided by:** owner (the scheme, the carriers and the nodes); AI recommendation accepted by default (how the stored text is read)

## Decision

A file kept on Ethereum in EthFS is a page Orivon loads, from three places that name it, through the Ethereum nodes the person chose, with every byte held against the address that names it.

- **The address.** `eth://0x` and the 40 hexadecimal digits of the File's pointer, and nothing else: no filename, no path, no query. A File's pointer is the address of its data contract, which commits to its bytes, so the address cannot be taken by someone else before its owner writes the file and cannot change under the name. The scheme is `eth`; the page is served at `https://<pointer>.eth.orivon` and shown as `eth://<pointer>`. `eth://vitalik.eth` is not an EthFS address and is refused with an error naming the accepted form: the scheme does not follow names.
- **The carriers on a name.** Two, both Orivon conventions that no published standard covers. A contenthash whose raw bytes are the UTF-8 text `eth://0x<pointer>` (the exact bytes of `eth://` are checked before the multicodec of ENSIP-7 is read, and a contenthash that starts with them and is not an address is `unsupported`, never read as another kind), the Site Owner Default; and the ENS text record `content.ethfs`, an `ethfs` record that loads when the person has the row On. A `.eth` name that carries only these opens in Orivon, not in the ENS app or through a gateway.
- **The record type.** `ethfs`, pointer `{ kind: 'ethfs', pointer }`, identifier `ethfs:<40 hex>` fixed by the record: a source that reports another identity for it is a fault. A File that takes part of a contract's code is reported with no identity, since no address commits to those bytes and they may change: it loads unchecked. A Web3 Score provider may file the identity under `ethfs:<pointer>` (`docs/architecture/web3-score-provider.md`).
- **The source.** One built-in row in the load order, `ethfs`, On by default and placed after the Swarm node and before the public IPFS gateways. It is the loading source and its row uses `ETH_NET_0_1_READONLY`: the file is read with the nodes of the person's order, never a node fixed in the build, so the row reads as needing setup while no Ethereum node is on. A profile whose saved order lacks the row gains it, On: both a saved load-order text and a profile's list of rows put it right after the nearest row before it in the recommended order that the profile holds, which moves none of the rows the person ordered.
- **How a file is read.** A mount asks a node for its newest block and pins every later read of the File to that block's number, then reads the File struct, each chunk's code and the sizes the File lists, and recomputes the CREATE2 pointer of the File and of every chunk before a byte is used. A node that fails to answer in its share of the mount's time passes the read to the next; a node that sends bytes that do not match is skipped and the next is asked, because the bytes are self-verifying, and only a node that proves its answers is believed when it says the File is absent. A File made of part of a contract's code has a part that no address commits to, so it is read only through a node that proves its answers, and an unproven node's answer passes the read to the next; a File over a bound of the library is not read.
- **What the stored text is.** An address carries no filename, so the text is read by what it is: when all of it is base64 in its one spelling it is decoded, and a result that begins as a gzip member is gunzipped within a bound; any other text is the file's own bytes. The media type is `text/html` when the file starts like a page, and unset otherwise. The file is the whole site: `/` serves it and any other path is not found. *Provisional*: this reads what the web uploader writes and plain HTML a person stores by hand. A publishing tool of Orivon's own that records how a File is wrapped would settle it; until then a publisher who wants raw bytes that happen to be valid base64 stores something that is not.
- **Tunnels.** A website in a tunnel's profile reads EthFS through the tunnel's own light client alone, as it reads a `.eth` name.

The code is `src/protocols/ethfs/` (the protocol beside the pure library), the record in `src/protocols/resolution/records.ts`, the carriers in `src/protocols/ens/`, and the row in `src/protocols/resolution/load-order.ts`.

## Context

The library that reads an EthFS file and checks its bytes exists; nothing loaded a page with it. A person who stores a page on Ethereum has no name for it that a browser opens, and the owner decided that EthFS is built into Orivon (the loading source and the read and write integration), reads through the browser-wide Ethereum nodes, and is addressed as `eth://` followed by the pointer.

## Alternatives considered

- **A filename in the address (`eth://<chain>/<filename>`).** Lost: a filename maps to a pointer by a read of the store that only a node's word or a storage proof settles, and the first writer keeps a name for good, so the same address can mean another file after a transfer of trust. The pointer needs no word of any node.
- **A fixed node for EthFS reads.** Lost: the person already chose the Ethereum nodes, and a second set would be a second place to see which file they open.
- **A contenthash codec of a published standard.** None covers EthFS. Registering one is the owner's to do with ENS; until then the exact bytes of `eth://` are the convention, and the codec check stays strict so a future one cannot be mistaken for it.
- **Reading the file as the bytes on chain, with no stored-text rules.** Lost: the web uploader, which is how most EthFS files are written, stores base64 and gzipped text, so the bytes on chain are not the page.
- **A filename extension to choose the wrapping.** Impossible by the address form above; the sniff on the decoded bytes is the only signal an address leaves.

## Reasoning

A pointer is the one name for a file that is verified end to end by a computation on the client, so every Ethereum node is as good as any other for reading it and a node is useful for availability alone. That makes reading through the person's own order of nodes correct, and a lying or withholding node a case of trying the next, never of showing wrong bytes. A row in the existing load order gives the person the same control they have over every other source, and the record type gives a name an owner the same way it does for Swarm.

## Consequences

- A name's owner can point at a File and the name opens only in Orivon; the carriers are conventions, not standards, and are listed in the glossary and the compatibility matrix as such.
- Every load asks the nodes for the newest block, the File struct and each chunk: a request for each, to a node that learns which file is opened. The privacy page lists it with the other Ethereum reads.
- The load order gains a built-in row, so a saved order is migrated, and the Loading view, the recommended order and the visual baselines change.
- The name's text records gain a ninth key, so the offchain budget per name grows from 18 to 20 queries (T31: the worst-case fan-out of one name grows by two).
- An `ethfs:` identity is a new score identifier kind; a provider that does not know it has no entry for it.
- The stored-text rules are provisional. A File written in a way they misread shows wrong bytes of its own, never another file's.

## Reversibility

- **Cost to reverse:** moderate. The scheme, the record key and the contenthash prefix are written into names owners publish, so removing one strands those names; the row, the gatherer and the stored-text rules are internal.
- **What would make us revisit:** a published ENSIP or EIP for an EthFS contenthash (adopt it beside the convention), or an Orivon publishing tool that records how a File is wrapped (replace the sniff with it).
