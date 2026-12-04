# Design notes: grants

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**Grants may be seeded from a pinned manifest before `registerApp`.** `hydrateFromPinnedManifest` reads a manifest proven a leaf of a hash-pinned bundle,
which ties the grants it keeps to a bundle the person consented to; a manifest saved bare to disk is not (A137). Forging it means forging a pin record and a
matching bundle, the boundary cached serving already relies on.

**An Allow for a code nothing defines is kept apart from a decline.** It stores no grant, since there is nothing to grant, and the browser does not ask about
the code again for the visit. It is not `declineFor`'s record: that one holds until the visit ends, so a page that asked for a site's own code before the
person added the integration defining it would never be asked again until a restart. `declineWhileUndefined`'s record is read only while no module defines
the code, so the next ask after an install is a question.

**`LedgerStorage` is synchronous, unlike `LoaderStorage`, on purpose.** Callers invoke
`Broker.registerApp` without awaiting it, which is safe only because nothing inside it yields;
an async write would let the next line run before the write landed.
`loader/cache/node-storage.ts` uses sync `fs` for tiny files for the same reason.

**An integration's principal is a key of the ledger, and never an app of a list.** Its grants, version floor and picks are kept under the hash of the principal
and read back at its own `registerApp`, against the manifest registered then, so a stored grant is never authority by itself. `isPersistableKey` follows
the origin that offers the integration, so one offered from a loopback or plain-http origin lives for the session only (T13c). The ledger holds a principal but
does not list it: `registeredOrigins` and `persistedApps` name sites, because the Settings list and the route and permission readers take each name for a site,
and a listener of `onGrantsChanged` is told the site that offers the integration, never the principal string. `forgetOrigin` takes a principal's records and
handles away under its own key and leaves its site's and its siblings'; its code grants are the code ledger's own (`forgetPrincipal`).
