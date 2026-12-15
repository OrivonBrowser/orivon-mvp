# Design notes: `src/packages/ipfs/integration/`

## The address of a kept copy

`ipfskept://<name>` is the third scheme of the package's declaration. The node's page makes the copy a site asked to open (`../node/kept-copies.ts`, `previewOpen`) and answers the address; this folder serves it.

**What the address is.** [`kept-address.ts`](kept-address.ts): 26 lower-case base32 characters from 128 random bits, never spelled as a content id, a key or a DNS name, so it names neither the folder nor the site. The copy's space on the node is a SHA-256 of the name under a fixed prefix: no site's space, and only the name reaches it.

**How the row serves it** ([`kept-mount.ts`](kept-mount.ts), called from [`row.ts`](row.ts)):
- The browser walks the person's rows for a typed address and asks each one to spell it and to mount it under the one scheme its records are read under (`ipfs`), with the typed name. So the row knows a copy's name by its shape in a call that names a row. A call that names none spells an address as it was typed, and refuses `ipfs://<name>` and `ipns://<name>`, so a name never opens at a host of another scheme.
- A mount is made only for the node row. The gateways row, a row another integration brought and a call that names no row are refused before the node is asked anything, because a copy exists only on the node on this computer.
- The mount reads the node's list of pins under the copy's own key and takes the copy only if it pins exactly one root. It mounts that root on the node's gatherer under that key, never under the partition the browser hands the mount, and reports no identity, so no score lookup names the folder.
- Every read first finds the root still pinned in the copy's space (an answer held at most 3 s, so a page that loads many files asks the node once) and answers a bare 404 with no block asked when it is not: the node asks peers for a block it lacks, which would tell them the content id of a folder nobody announced. A failed check is `unavailable`, never an answer from the cache.
- Every answer carries the policy of `KEPT_CSP` (script may run; nothing it asks for leaves the copy's own files) and a permissions policy that allows no device. The browser enforces both beside its own policy, which they can only narrow.

**What a page of a copy can do.** It is an ordinary page of its own origin: it has the `orivon` object, keeps its storage as any page, and may navigate, open a window or use WebRTC; the policy stops what it asks for by request (fetch, XHR, WebSocket, EventSource, a beacon, an image, a script, a style sheet, a frame and a form post). Whoever holds the address can open the folder in this browser until the page lets the copy go; it opens in no other browser.
