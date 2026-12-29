# ADR-0177: Library modules are shared by hash and run with their caller's grants

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** architecture / security
- **Decided by:** owner

## Decision

A library is a WebAssembly module with no state and no grants of its own, named by the SHA-256 of its bytes. A pinned Web3site
or an installed integration that declares one (`type: library`, `library: lib.<name>@<semver>`, `module`, `hash`) has its
module kept once on this computer, under the profile, in a file named by that hash; every other site that declares the same hash
is served that file instead of keeping its own, for a library a page loads.

- **The hash decides, the id is only a name.** `lib.<name>@<semver>` is what a person reads. Two sites that declare the same id
  with different hashes name two different copies.
- **Adding a library asks nothing.** It holds no grant, uses no code and runs with the grants of whatever calls it, so there is
  nothing to approve; the install question lists the other things a site brings and says nothing of its libraries. A library is
  accepted only from a Web3site that is kept on this computer and from an installed integration, so an online page cannot
  fill the store.
- **The site's own file is checked before the shared copy is served, and no request waits on the shared copy.** The loader hashes the
  pinned file a declaration names and serves the shared copy only when that file is the declared module. At a load, a site cannot
  declare a hash it does not carry to learn whether this computer holds it. The shared copy is then looked for in the background, once
  for each module and handler (opened and hashed, or kept from the site's own file when none is held), and every request is answered
  from the site's own file until that has found it intact, so the first answers do the same local reads whether the copy is held or not.
- **A pinned module is the held copy, linked.** When a site is pinned, and when its handler is built (before any response) if the store holds the copy, its pinned module is replaced by a hard
  link to the store's file once both are shown to hash to the declared hash; where a link cannot be made the site keeps its own
  file. Sites and store hold the bytes once, and nothing is ever written through a link.
- **A site that is kept, or has been answered, is not asked for a module the store holds.** When its files are downloaded, a declared
  module whose hash the store holds is staged as a link to the held copy and read back, and must hash to the declared hash; if it
  does not, the module is requested as any other file. Before the person has answered, and for a site never kept, the site is asked
  for every file it declares, held or not.
- **Online sites and private windows load their own file.** A site that is not served from its pin loads its own copy as before.
  A private session starts no store, reads none and writes none, and "Allow in private windows" does not apply to libraries.
- **A component links a library through the interface it imports.** A library a component links is a component of its own, with
  jco's output beside its module, and the component's world imports `orivon:lib/<name>@<version>`. The browser instantiates the library
  in the component's Worker with only the clocks, random numbers and stream types the component's host holds, and hands what it
  exports to the component as that import. Glue that names a socket, a file, the command line, http or a code is refused, so a library
  borrows no power from its caller beyond what is harmless to share. A linked library runs from the site's pinned output and nothing of it
  is shared: the store holds only the module, a browser cannot instantiate a component, and the module's hash does not cover the glue.
  This is *provisional*: whether a linked library must be shared between sites settles it, and sharing would need each output file
  kept in the store by its own hash and checked against the site's pin.
- **A person can see and remove them.** `orivon://integrations`, Libraries, lists each copy with the sites that use it and its
  size; removing one needs two presses and every site that used it loads its own copy again.

## Context

Step 9 of the Integrations build adds libraries so that heavy modules several sites bring (a database engine, a codec) are
fetched and stored once. The loader already pins a site's bundle per origin; the question is where a shared module may come
from without letting a page probe the computer or putting a module in front of a caller that did not ship it.

## Alternatives considered

- **A copy of each library in each site's pin only.** Rejected: it is what happens today, and it stores and downloads the same
  bytes once for each site.
- **Serve the shared copy whenever the hash matches, without looking at the site's own file.** Rejected: a site could declare any
  hash and read back from the timing or the result of a load whether the computer holds a module, which leaks what other sites
  the person visited.
- **Do not ask any site for a module the store holds.** Rejected: a page that hints a manifest could declare any hash and read from
  its own server's log whether a request for the module came, before the person was asked anything. The saving is taken only
  after the person has answered or for a site already kept.
- **Copy the held file into each pin.** Rejected: it keeps N+1 copies of the same bytes, one more than before the store.
- **Fetch an absent library from the network when the site is not yet pinned.** Rejected: the load path would then differ
  in time between the two cases, and a fetch for a module the site already carries is the very leak above.
- **Share the compiled module between pages.** Not possible: a `WebAssembly.Module` cannot cross processes, so only the file
  is shared and each page still compiles its own.
- **Ask when a library is added.** Rejected: there is nothing to decide, because the library gains no power the caller lacks.

## Reasoning

Keeping the file by its hash means nothing has to be trusted about where it came from: the bytes are checked once when kept, and
a site can only be handed bytes its own pin already proved. Serving after the site's own file is hashed, and answering from that
file until the shared copy has been found intact in the background, makes the paths of a request the same work whether the copy
is held or not, which is what keeps the copy's presence from being observable and bounds the hashing a page can cause to a fixed number of hashes
for each handler, none for each fetch.

## Consequences

- A module that a site declares as a library must also be in the site's own bundle. The first download of a site brings it while
  the question is open, and a site answered or kept before its download is not asked for a module the store holds; either way the
  pinned file is a link to the store's file, so any number of sites and the store hold the bytes once on one volume.
- A site that is kept, or has been answered, can see from its own server that a declared module was not requested, and so that this
  computer holds a module with that hash; it can declare several hashes to test. This is the cost of not downloading the same
  bytes again, taken only after the person has answered. Before that, and in a private window, nothing differs.
  *Provisional:* the owner's answer on whether a site the person kept may see a module go unrequested settles it, against spec
  section 14's sentence that a site cannot learn which libraries the person has.
- An installed integration's bundle is fetched by a loader that is not offered the store, and its library is kept into the store after
  the pin, so in this build an integration holds its own copy as well as the store's and is asked for the file.
- A copy held when the handler is built is linked before any response exists. A link made later, once the store has taken the site's
  file, can replace the pinned file under a response already built from it; such a response is read from the linked file, which is
  the same bytes hashed to the declared hash, so it does not fail.
- Every handler of a site with a declared library hashes a fixed number of times, none for each fetch: the held search is one hash of the
  shared copy, and the absent search is a verified write of the site's file into the store plus one hash, with the site's own file
  hashed once besides and the link hashing both sides, a cost proportional to the module size and paid in the background. The first requests of a load are answered from the site's own file
  even when a copy is held, so the page's first fetch of the module is a file read and the shared copy serves later ones. What a
  page can still time is the main process's load while that search runs (a hash, and a copy into the store when none is held), once
  for each hash a site brings, because the site's own load then keeps the copy.
- A site removed from this computer unlinks its own names and forgets its use of each copy; a copy no other site uses is removed
  with it. A copy removed from the store leaves every site's link in place, and the store keeps it again at the site's next load.
- A linked library is not shared between sites (*provisional*): its store copy is kept and listed but never read by a component. Sharing it needs
  each output file kept by its own hash and checked against the site's pin.
- Nothing opens a pinned file or a store file for writing: a pinned file is replaced by a rename or removed, a store file is
  written to a temporary file and renamed into place or removed, and the files an app itself writes are in a folder beside the
  pinned ones, so a write cannot reach another name of the same file. A tool
  outside Orivon that edits one of them in place would change every name of it.
- Where a hard link cannot be made (another volume, a filesystem without links) a site keeps its own copy and a staged file is a
  copy: the saving is lost and nothing fails.
- The hash is checked when a copy is kept, before a link is made and once per handler before a pinned load is handed the copy, which is then served only while it is the file that was hashed.

## Reversibility

- **Cost to reverse:** moderate. The store and the load path are two files; sites keep their own copies, so removing the feature
  leaves them working.
- **What would make us revisit:** a way to share the compiled module across pages, a measured leak in the equal-work load path, or
  a use of the unrequested-module signal by a site the person kept.
