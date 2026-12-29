# ADR-0268: A site opens a folder it keeps at an address the IPFS integration answers

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-12-15
- **Type:** architecture / security
- **Decided by:** owner (core adds no door and no function for a preview; the IPFS integration shows a site's kept files its own way, and a promise it cannot keep that way goes); AI recommendation for the shape and the bounds below, which are *provisional*
- **Builds on:** [ADR-0145](ADR-0145-standard-codes-and-the-standard-boundary-module.md) (minor versions add functions and groups), [ADR-0252](ADR-0252-every-built-in-service-is-an-integration-and-core-holds-none.md) (core holds no service)

## Decision

`previewOpen(cid)` of `IPFS_0_2` and `IPFS_0_3` is answered by the integration that provides the code, and it answers a string: the address, `ipfskept://<name>`, of a copy of the folder a site keeps. The IPFS package's node page makes the copy from the blocks the caller's own space holds, imports it into a space of its own that only the name reaches, and lets it go when the site unpins the folder, when the site's space is retired, at a clear, when it is the oldest past two for one site or eight in all (*provisional*), and at the page's start. The package's protocol row serves the address from the node on this computer. The site opens the address as it opens any address (a link, `window.open`, or the person types it); the tab is an ordinary page of its own origin, narrowed by a `content-security-policy` the row sends. The `preview` group is no longer `coreAnswered`; core keeps no preview door, function, flag or caller.

## Context

The preview was a tab drawn by core, sealed from the network, with the frame's words, an emptied storage and no `orivon` object, and the group was answered by a core provider that no installed integration was asked for. Core holds no service, and the IPFS integration already holds what a preview needs: reads in the caller's space, a CAR import into a space, one pin or import at a time, the package's own protocol rows, and a durable list of spaces it lets go of.

## Alternatives considered

- **A core door that lets an integration show a folder in a tab core draws.** Core would hold what only the integration knows, and a mechanism for one integration is a door every other integration's page would find open.
- **Core shows a folder an integration hands it.** The same reason: core keeps the preview code, and an integration that answers the call hands over files the person has no way to tell from any other.
- **The package's page as the preview.** It is drawn in the node declaration's session, so a site's scripts run there would hold the node's storage, `use` and reach.
- **`ipfs://<cid>` as it is.** A tab's space is its own origin's, and the node keys blocks by space and content id: an unannounced folder is not in that space, so the node would ask peers for it and tell them the content id.
- **An address that carries the site's space stamp.** The address would be a key to the site's own space.
- **One shared preview space.** One site's address would reach another site's files.
- **A record in the node that maps a name to a site's stamp and root.** The row would hold another space's stamp, and a read after an unpin could make the node fetch a block it let go of from peers.

## Reasoning

A copy in a space of its own, made only inside a hold of the caller's space and imported (never pinned by its content id, which would fetch blocks from peers), keeps the promises that matter: no page reads another site's kept files (the root has to be one the caller pins, and the node is asked nothing else), nothing is announced (the copy is in no list `provide` reads), and no node token or port reaches a page (the tab gets files only, under the copy's store key). It needs no core code, so the integration implementer chooses the way.

## Consequences

- What only a core-drawn tab could promise goes: the frame that says Preview and the short form, no `orivon` object and no grant, storage emptied when the tab closes, no navigation, new window or WebRTC. The page of a preview is an ordinary page of its own origin; its address stays in history and opens "not found" once the copy is let go of.
- Whoever holds the address can open that one folder in this browser until it is let go of; it opens in no other browser. The security model says so.
- `previewInspect` and `previewInspectFolder` go with the `inspect` group: no integration can run a page nobody sees, read its console or take its picture.
- The copy is bounded to 32 MiB and 8,192 blocks, and a site is never told it has too many copies (the integration never learns that a tab closed): the oldest is let go of.
- A pin let go of waits for a copy of its space that is being read, so no block is let go of while it is read.
- The report counts the copies asked for by how each call ended, the copies held now and the copies let go of by why, never a content id, a name or a space.

## Reversibility

- **Cost to reverse:** moderate (the module's `preview` group changes again, and the apps that open an address stop working).
- **What would make us revisit:** a measurement that shows the bounds too low for real folders, or an integration that needs a tab core draws.
