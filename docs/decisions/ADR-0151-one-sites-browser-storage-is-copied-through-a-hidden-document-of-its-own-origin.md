# ADR-0151: One site's browser storage is copied through a hidden document of its own origin

- **Status:** accepted
- **Date:** 2026-10-26
- **Type:** architecture
- **Decided by:** owner (the export and import of a site's data), AI recommendation accepted by default (the mechanism and the format)

## Decision

A site's cookies, local storage and IndexedDB are copied out and back through the web platform's own API, and are
written as validated JSON. Cookies go through the site's Electron session. Local storage and IndexedDB go through a
hidden, offscreen document whose origin is the site's origin, created in the session the site's own tab runs in
(`src/main/site-storage/`). The files are `orivon-storage/1`, the values in them are `orivon-structured/1`, and each is
versioned on its own. [`docs/architecture/site-export-format.md`](../architecture/site-export-format.md) is the
specification. Importing clears the origin's cookies, local storage and IndexedDB and then writes the copy, after the
whole copy has been read and checked.

## Context

A person exports a Web3site's data and imports it on another profile or machine, and the export carries the site's
browser storage next to its files and permissions. Orivon runs an app kept offline in a partition of its own, but every
other site shares the default session, so a copy of a storage folder would cover only some sites. The storage has to be
read and written while the browser runs, and what is imported is data from a file anyone may have made.

## Alternatives considered

- **Copy the partition folder while the profile is idle.** Only apps kept offline have a partition of their own.
  Chromium's LevelDB layout ties a copy to the Chromium version that wrote it, and cannot be validated without a native
  reader (CLAUDE.md Rule 8). Electron never closes a live session, so writing into one is unsafe.
- **Read IndexedDB over the DevTools protocol (`webContents.debugger`).** The protocol reads IndexedDB and cannot
  write it.
- **A preload or a page script in the site's own tab.** It needs a tab, runs beside the site's own scripts and
  extensions, and cannot be used when the tab is the thing being replaced.

## Reasoning

A document of the site's origin sees exactly the storage the site sees, in whichever session the site runs in, and the
platform's own API enforces what is legal to write. The copy is a logical one, so it moves between Chromium versions
and between systems, and it can be checked field by field before the old storage is touched. The encoding is JSON so
that the document can answer through `executeJavaScriptInIsolatedWorld` and the copy can be a file; a value is written
in pages of about 4 MiB so that a large store never has to cross as one message. Checking the whole copy first, then
clearing, then writing narrows the harm of a bad file to what a valid copy of another site's data could do.

## Consequences

- It works for every session a site can run in, the shared default session included. A site that shares a host with
  another site on a different port shares its cookies, so a copy of one holds the other's cookies, and importing
  removes them. Only the cookies of exactly the origin's host are removed, never those of its parent domain or its
  subdomains: Electron's origin-filtered clearing removes cookies for the whole registrable domain, which would sign the
  person out of every sibling site, so the runner removes the host's cookies one by one instead.
- Session storage, Cache Storage, service workers and file system handles are not copied. A value structured clone
  cannot carry (a `CryptoKey`, a function) is written as `skip` and counted.
- The caller proves that no tab of the site is open, and the runner asks again right before it clears: an open page
  holds its databases open, and clearing would close them under it. A copy that fails after the clearing leaves what
  was written so far and says so.
- Content scripts of an extension installed in the default session may run in the hidden document. They are kept out
  of its isolated world, and a practice test checks it with a real ad blocker.
- The format has limits (64 databases, 256 stores, 256 MiB, 4 MiB pages, 1024 cookies). A site above them cannot be
  copied.
- The first release writes `orivon-structured/1`; a newer writer chooses a new name and an older reader refuses it by
  name.

## Reversibility

- **Cost to reverse:** moderate. A reader must keep reading `orivon-storage/1` and `orivon-structured/1` for as long as
  an export made with them can be imported.
- **What would make us revisit:** a platform that stops letting a hidden document share a site's session, or a store
  past the limits that people need to copy.
