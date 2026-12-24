# Design notes: `src/packages/ipfs/integration/`

## The address of a kept copy

`ipfskept://<name>` is the third scheme of the package's declaration. The node's page makes the copy a site asked to open (`../node/kept-copies.ts`, `previewOpen`) and answers the address; this folder serves it.

**What the address is.** [`kept-address.ts`](kept-address.ts): 26 lower-case base32 characters from 128 random bits, never spelled as a content id, a key or a DNS name, so it names neither the folder nor the site. The copy's space on the node is a SHA-256 of the name under a fixed prefix: no site's space, and only the name reaches it.

**How the row serves it** ([`kept-mount.ts`](kept-mount.ts), called from [`row.ts`](row.ts)):
- The browser walks the person's rows for a typed address and asks each one to spell it and to mount it under the one scheme its records are read under (`ipfs`), with the typed name. So the row knows a copy's name by its shape in a call that names a row. A call that names none spells an address as it was typed, and refuses `ipfs://<name>` and `ipns://<name>`. The walk does not tell the row which of its schemes a host was typed under, so a copy also answers at the hosts `<name>.ipfs.orivon` and `<name>.ipns.orivon` (a link or a typed `https://` address of one), unchecked, under the same policy and only on the node row; opening one still needs the name. A DNS name typed under `ipfskept://` is read as under the package's other schemes: its DNSLink content opens, with no copy's policy.
- A mount is made only for the node row. The gateways row, a row another integration brought and a call that names no row are answered `unavailable` before the node is asked anything, which hands the walk on to the node row (a refusal would end it), because a copy exists only on the node on this computer.
- The mount reads the node's list of pins under the copy's own key and takes the copy only if it pins exactly one root. It mounts that root on the node's gatherer under that key, never under the partition the browser hands the mount, and reports no identity, so no score lookup names the folder.
- Every read first finds the root still pinned in the copy's space (an answer held at most 3 s, so a page that loads many files asks the node once) and answers a bare 404 with no block asked when it is not: the node asks peers for a block it lacks, which would tell them the content id of a folder nobody announced. A failed check is `unavailable`, never an answer from the cache.
- Every answer carries the policy of `KEPT_CSP` (script may run; nothing it asks for leaves the copy's own files) a permissions policy that turns off the device features it names (`KEPT_PERMISSIONS`: camera, microphone, location, USB, HID, serial, Bluetooth, MIDI, payment, the motion sensors, XR, clipboard read, display capture, autoplay) and a referrer policy of `no-referrer`, so a link out of a copy does not tell where it came from. The browser enforces them beside its own policy, which they can only narrow.

**What a page of a copy can do.** It is an ordinary page of its own origin: it has the `orivon` object, keeps its storage as any page, and may navigate, open a window or use WebRTC; the policy stops what it asks for by request (fetch, XHR, WebSocket, EventSource, a beacon, an image, a script, a style sheet, a frame and a form post). Whoever holds the address can open the folder in this browser until the page lets the copy go; it opens in no other browser.

## The words a page is told of a pin the node refuses

**A pin the node refuses for a reason a site can act on is told in words of its own.** A pin the node ends with no block landing (504, or 404 when none arrived) is `unavailable` or `not-found` in `NOT_ON_NETWORK_WORDS`; a 500 (a fault of the node's own store or of an address it was given), a 429 (the node is keeping other content) and a 400 (a block it cannot check or read) are `unavailable` in `NODE_FAULT_WORDS`, `NODE_BUSY_WORDS` and `CANNOT_KEEP_WORDS`, which a page may read ([`keep-words.ts`](keep-words.ts)). The node's page says them for a site's pin ([`../node/keep.ts`](../node/keep.ts)).

## A name nobody answers for

An `ipns://` address opens the version this device last saw when no newer record can be had, so a site whose files are here opens with the network gone ([`../library/kept-record.ts`](../library/kept-record.ts); the reader's page keeps the records in its own storage, [`kept-records.ts`](kept-records.ts)).

- **It is no new trust.** The record kept is the one the key signed. It is checked again as a source's would be: the signature, the end it states, and the newest sequence seen. One that has ended opens nothing, and the page says the day it ended.
- **The sources are asked first, always**, since the node on this computer may hold a newer record with no network at all. While the computer says it is offline they get `IPNS_SETTLE_GRACE_MS`; otherwise one source's own wait, so what is kept never takes the place of an answer that was only slow. A name with a kept record gets no patient retry: the node's wait before it (`LOCAL_NODE_MISS_MEMORY_MS`) is longer than a mount has.
- **A source that lied is told**, and a source that offers only older records than the one kept is passed over.
- **The load's step says so**, and nothing else does: the next load asks again.
- **Only the reader does this.** The node's page, which answers a site that asks what a name points to now (`IPFS_0_3`), reads no kept record.

A `.eth` name is not opened this way: its pointer is proved against Ethereum at each load, and nothing is shown before the proof. An app the browser keeps whole opens from its pin, whatever its address.

## Reading ahead

A tab reads a site over the six connections Chromium keeps to one host and finds its files in rounds: the document, then its scripts and styles, then what those import. Each round pays the network's wait for each block. The reader holds the verified document first, so [`read-ahead.ts`](read-ahead.ts) reads the files it names before the page asks. The blocks land in the mount's memory, where the page's read finds them or joins the read under way, so a file is fetched once. Only the same source is asked, for files of the same site.

- **What starts it.** A read that answered the whole of a page, a style or a script of at most 1 MiB. The text is matched, never parsed into a document or run. Only addresses of the same site are taken; a page with a `<base href>` gives none, and a script gives only the imports written as a path.
- **Who does it.** A mount of the node's row or the gateways' row that has a space to keep blocks in. A kept copy, a row another integration brought and a mount with no space read only what is asked.
- **It gives way.** Every read ahead is a read behind (`../../../protocols/resolution/slots.ts`): a read the page waits on takes the next free slot first. A read already at the source is not stopped.
- **Bounds of a mount.** 128 files, 8 MiB in all, 12 at once, three rounds deep (the document, its files, their imports), nothing over 1 MiB, each path once, and 20 s from the first one: what a page loads first, and no more than the mount's memory holds comfortably, from a text that may name any number of files. It ends at once when the mount is dropped or its space retired.
- **A failure says nothing.** No line, no refusal and no count: the page's own read of that file asks again and reports what it finds.

What the node lets one site fetch at once (`LOCAL_NODE_PARTITION_CONCURRENCY`, `../library/gatherer.ts`) bounds what reading ahead can gain: a page's six connections already fill a smaller share.
