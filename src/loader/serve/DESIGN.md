# Design notes: answering a request against the pinned bundle

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`path.ts`](path.ts)'s `resolveRequestPath` answers a folder with the folder's own pinned `index.html`, as a first visit answers a folder whose index document is `index.html`.**
A site visited for the first time over IPFS is served by the verifier, which answers `/` and every folder with that folder's `index.html` and sends the folder's
address without its closing slash to the slash form. A pinned copy that knew only `/`, an exact path and the history fallback would open `/about/` on the entry
once the site is installed, so a multi-page site (a static export, or folders written by hand) would show one page before the install and another after.
After the exact pinned path and the retained files, and before the history fallback, the pinned `<folder>/index.html` is therefore tried: `/about/` answers with
that file, and `/about` is redirected to `/about/` with its query kept, so the page's relative URLs resolve against its own folder.

The name `index.html` is the only one the installed copy knows, before this rule and after it. A site read from Swarm names its own index document in its
manifest, and its first visit answers a folder with that document, whatever it is called (`src/protocols/swarm/gatherer.ts`), sending the folder's address to the
slash form only when the document is an `index.html` (`src/protocols/verifier-host/serve/server.ts`). Once such a site is installed with a folder pinned as
`about/home.html`, `/about/` is no folder this copy answers for: a navigation gets the entry, any other request nothing. This build does not carry the manifest's
index document into the installed copy.

- **Every request, not only a navigation.** The verifier does not tell the two apart here, and the rule hands a subresource request nothing that a request for
  `/about/index.html` does not already hand it. A single-page site pins no such file, so for it nothing changes: a navigation to an unknown route gets the entry
  and every other request is denied.
- **Only a pinned file answers.** The file's path is made from the request as written and checked by `canonicalAssetPath`, which refuses a path with a closing
  slash itself, so a dot segment (encoded or not) or an empty segment names no folder. The retained files of an earlier pin never make a folder answer, and a
  folder that pins other files and no `index.html` is denied (a navigation to it gets the entry, as any route does). On a first visit over IPFS the verifier lists
  such a folder's entries; a pinned copy serves files and makes no page of its own.
- **A clean address is not made.** `/about` answered by `about.html` would be an address the first visit refuses, so a site that worked once installed would not
  work on its first visit.
- **A redirect is a 302 and carries the headers of the pinned file its address answers with.** Like the root's, a folder's redirect keeps nothing in the browser's
  cache, so a later version that drops the folder is not answered from a remembered redirect. Electron hands the page the redirect's headers with the final body,
  so the type and policy it carries are those of the file the address answers with (`ResolvedRedirect.destinationFile`), not of the address, which has no extension
  to type it by (a folder) or carries a query (the root); the README's note on the redirect the loader issues has the measurement. The engine applies the
  redirect's headers to whatever the next request returns, so when that is not the file (a held page while a site is still being read, a denial, a version that
  changed between the two requests) the page runs under the site's own policy all the same. This holds for the root's redirect too.

## A declared library module and the shared copy

The site's own file proves the same bytes before the shared copy serves it, and no request waits on the shared copy. [`library-route.ts`](library-route.ts) hashes the pinned file a manifest names as a library module, once for
each handler, whether or not a shared copy is held. A site that declares a hash it does not ship therefore learns nothing of what
this computer holds (a kept site can learn it from a download, see the decision record's Consequences). Only then is the shared copy
looked for, in the background and once for each module: it is opened and hashed, or, when none is held, the site's own file is offered
to the store and the copy it becomes is hashed. Until that has found the copy intact, every request is answered from the site's own file,
so the first answers are the same work, with the same bytes and headers, held or not, and a page that fetches the module in a loop drives
a fixed number of hashes for each handler and none for each fetch. Afterwards a request opens the shared copy to describe it and serves it unhashed; a copy
that is no longer the file that was hashed (replaced, or removed) sends the request to the site's own file and starts the search again.
What remains visible to a page is the main process's load while that search runs: one hash of a file of at most 64 MiB when the copy is
held, and a verified write of it into the store plus one hash when none is held, once for each module and handler. A copy found not to hash to its name is marked unusable in the store (nothing is removed, and its entry stays), the site's own file
is served, and the file offered to the store replaces the copy; a copy that cannot be read to its end changes nothing. A copy held when the handler is built is linked at once, before any response exists; one found later is linked when it is first served, and a
response built from the site's own file before then is read from the linked file (`ownFile`). The link replaces the pinned file with the
store's file (`../cache/library-link.ts`), so the bytes are on disk once. A search that ends with no copy to be had (the store refused the file) is not repeated by that handler. A
handler built without a store (a private session) serves every file as pinned.
