# Design notes: answering a request against the pinned bundle

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**[`path.ts`](path.ts)'s `resolveRequestPath` answers a folder with the folder's own pinned `index.html`, because the first visit of the same site does.**
A site visited for the first time over IPFS or a name is served by the verifier, which answers `/` and every folder with that folder's `index.html` and sends
the folder's address without its closing slash to the slash form. A pinned copy that knew only `/`, an exact path and the history fallback would open `/about/`
on the entry once the site is installed, so a multi-page site (a static export, or folders written by hand) would show one page before the install and another after.
After the exact pinned path and the retained files, and before the history fallback, the pinned `<folder>/index.html` is therefore tried: `/about/` answers with
that file, and `/about` is redirected to `/about/` with its query kept, so the page's relative URLs resolve against its own folder.

- **Every request, not only a navigation.** The verifier does not tell the two apart here, and the rule hands a subresource request nothing that a request for
  `/about/index.html` does not already hand it. A single-page site pins no such file, so for it nothing changes: a navigation to an unknown route gets the entry
  and every other request is denied.
- **Only a pinned file answers.** The file's path is made from the request as written and checked by `canonicalAssetPath`, which refuses a path with a closing
  slash itself, so a dot segment (encoded or not) or an empty segment names no folder. The retained files of an earlier pin never make a folder answer, and a
  folder that pins other files and no `index.html` is denied (a navigation to it gets the entry, as any route does). The verifier lists such a folder's entries on
  a first visit; a pinned copy serves files and makes no page of its own.
- **A clean address is not made.** `/about` answered by `about.html` would be an address the first visit refuses, so a site that worked once installed would not
  work on its first visit.
- **The redirect is a 302 and carries the index file's headers.** Like the root's redirect, it keeps nothing in the browser's cache, so a later version that drops
  the folder is not answered from a remembered redirect. Electron hands the page the redirect's headers with the final body, so the type and policy it carries
  are those of the file the address answers with (`ResolvedRedirect.destinationFile`), not of the folder address, which has no extension to type it by; the
  README's note on the redirect the loader issues has the measurement.
