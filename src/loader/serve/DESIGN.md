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
