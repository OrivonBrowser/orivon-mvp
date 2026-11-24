# `src/protocols/ipfs-node/`: why it is as it is

The README is the map; this holds the reasons for decisions the README does not carry.

**A site keeps 512 MiB and the node's store is 8 GiB, on purpose.** The pins of all sites together may hold half the store, so one site's cap is an eighth of that budget and no one site can take
it from the rest. A larger folder than one import's 32 MiB comes in parts, and the node's own cap on what a site keeps in all is what bounds them. The store cap is the disk the node may take of the person's computer:
provisional, to be settled by measuring what a person's pins need; a different budget moves the site's cap with it.

**[`dialable-addresses.ts`](dialable-addresses.ts) passes on only the addresses a peer can dial, on purpose.** The node lists every address it listens on, loopback and private ones included, which say
nothing to a peer and would tell a page how the computer is networked. What is kept is the public ones and the relay ones, at most sixteen of at most 512 characters, each naming the node's peer id, so a
page is never handed a list of the node's choosing without limit.
