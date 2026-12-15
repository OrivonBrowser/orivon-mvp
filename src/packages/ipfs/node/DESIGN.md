# Design notes: `src/packages/ipfs/node/`

## Copies of kept folders a site opens

`previewOpen(cid)` of `IPFS_0_2` and `IPFS_0_3` is answered here, by [`kept-copies.ts`](kept-copies.ts), and nowhere else: it answers the address of a copy of a folder the site keeps, and the site opens the address as it opens any
address. The package's protocol row serves the address from the node on this computer ([`../integration/kept-address.ts`](../integration/kept-address.ts) names the address and the copy's space).

**What a copy is.** The root must be in the caller's own pins (`pins` of the caller's space), else the call is `invalid` and the node was asked nothing else. The page then reads the folder from that root with `block(space, cid, network false)`
in the caller's space, inside a hold of that space (`Keeps.hold`, the same book of turns the pins use): a pin of that space is not let go of while its blocks are read, because a read of a block the node had let go of may ask peers for it, and
that would tell them the content id of a folder nobody announced. The blocks are written as one CAR, bounded to 32 MiB (`MAX_IMPORT_BYTES`) and 8,192 blocks (*provisional*: no measurement stands behind the second), root first. A folder past either is `limit`
and nothing is imported. The CAR is imported into the copy's space, the SHA-256 of a fixed prefix and a random name of 128 bits: a space no site's stamp is, which only the name reaches. The copy is never pinned by its content id (a pin in a space
that lacks the blocks would fetch them from peers) and is in no list of what the node announces.

**What is kept in order to let it go.** The copy's space is written to the page's own durable list before the import (`KEPT_COPIES`, the same list type as the spaces the page keeps in), and struck out once the node has let go of the copy. A copy
is let go of when the site unpins its root (`provided.ts` tells the book after the node has let the pin go), when the browser retires the space it was made from or clears the cache (`forget.ts`), when it is the oldest past two for one space or
eight in all (*provisional*; a site is never told it has too many, because the page never learns that a tab closed), and at the page's start, for every listed space, before any copy is made. A let-go the node could not be asked for leaves the line, and
is made again at the next health check that passes.

**What the page tells the report.** Counts and closed words only (`../publish-report.ts`): the copies asked for by how the call ended (`previews`), the copies let go of by why (`copies`: `unpinned`, `retired`, `cleared`, `evicted`, `restart`) and
how many are held now (`holds.copies`). No content id, name or space.

**Left out, and why.** A core door or function that shows a handed folder (core would hold what only this integration knows); the node's GUI page (it draws in the node's own session, so a site's scripts run there would hold the node's storage);
`ipfs://<cid>` as it is (the tab's space is the tab's origin's, so the node would ask peers for an unannounced folder); an address that carries the site's space stamp, and one shared preview space (one site's address would reach another's
files); a record in the node mapping a name to a site's stamp and root (the row would hold another space's stamp, and a read after an unpin could make the node fetch what it let go of).
