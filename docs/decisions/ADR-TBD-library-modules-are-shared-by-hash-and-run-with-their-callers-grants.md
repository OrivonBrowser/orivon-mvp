# ADR-TBD: Library modules are shared by hash and run with their caller's grants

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
- **The site's own file is checked before the shared copy is served.** The loader hashes the pinned file a declaration names and
  serves the shared copy only when that file is the declared module. A site cannot declare a hash it does not carry to learn
  whether this computer holds it, and the load does the same local reads and the same hashing whether the copy is held or not.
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
- **Fetch an absent library from the network when the site is not yet pinned.** Rejected: the load path would then differ
  in time between the two cases, and a fetch for a module the site already carries is the very leak above.
- **Share the compiled module between pages.** Not possible: a `WebAssembly.Module` cannot cross processes, so only the file
  is shared and each page still compiles its own.
- **Ask when a library is added.** Rejected: there is nothing to decide, because the library gains no power the caller lacks.

## Reasoning

Keeping the file by its hash means nothing has to be trusted about where it came from: the bytes are checked once when kept, and
a site can only be handed bytes its own pin already proved. Serving after the site's own file is hashed makes both paths
the same work, which is what keeps the copy's presence from being observable.

## Consequences

- A module that a site declares as a library must also be in the site's own bundle, which the site's pin holds as it does any other
  file; the saving is on disk and on later downloads, not on the first visit.
- Every pinned load of a site with a declared library hashes that file once per handler, a cost proportional to the module size.
- A site removed from this computer forgets its use of each copy, and a copy no other site uses is removed with it.
- A linked library is not shared between sites (*provisional*): its store copy is kept and listed but never read by a component. Sharing it needs
  each output file kept by its own hash and checked against the site's pin.
- The hash is checked when a copy is kept and again before a pinned load is handed it.

## Reversibility

- **Cost to reverse:** moderate. The store and the load path are two files; sites keep their own copies, so removing the feature
  leaves them working.
- **What would make us revisit:** a way to share the compiled module across pages, or a measured leak in the equal-work load path.
