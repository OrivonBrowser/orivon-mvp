# Design notes: grants

Why the code here has its shape. Read it only when changing one of these decisions; [README.md](README.md) is the map.

**Grants may be seeded from a pinned manifest before `registerApp`.** `hydrateFromPinnedManifest` reads a manifest proven a leaf of a hash-pinned bundle,
which ties the grants it keeps to a bundle the person consented to; a manifest saved bare to disk is not (A137). Forging it means forging a pin record and a
matching manifest, the boundary cached serving already relies on.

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

## A group main takes for a moment comes back through its own door

While a standard is installed or removed, main's pass takes from the ledger (`revokePrincipal`) each group of an integration that the rules refuse in the state the change has reached, so no call that comes first is allowed it. The state the change settles in may not refuse it: a standard installed and removed in one burst, or a definition that goes before the rules are judged again. That group was taken only for a moment, and the integration's record still lists it. `restorePrincipal` puts it back as the remembered grant, asked at install, that it was. It does not go through `grantPrincipal`, because that door records only groups a defined code lists, and a use of a code nothing defines is never judged, so such a group is not one a rule refuses. A budget the person set on a group goes with the row that was taken, so the pass reads each row's (`grantedPrincipal`) before it takes it and `restorePrincipal` puts the group back with it: an integration's default is no limit, so a row put back with no figure would read as unlimited, and a group whose budget could not be read is not put back. A group the ledger holds again by then is left as it is, its duration and its figure: it was given since the take.

## A stored file that cannot be read holds rows nobody knows

A missing file holds no rows. A file that is there and cannot be opened, is not JSON, holds no list of grants or is of a version other than the one this browser reads (a newer browser's rows would be lost by reading it as empty) makes `CodeGrantStorage.read` throw; a file that names another principal holds none of this principal's rows and reads as none. The ledger then holds no row of that principal in the run, so no call is allowed on it, and says so once, naming the file's folder and the error code and never the principal. `grantedKnown` is the read for a caller that judges a person's record by what the ledger holds (a start of the installed integrations): it throws `internal` for such a principal, where `granted` answers with no rows, because an empty answer from a file nobody read would drop every group of the record, and the ledger, once the file reads again, would allow calls the entry shows off. No write or delete goes over such a file, as a refused write: the change is applied in memory and `internal` is thrown after, because a write would replace the rows it could not read. Forgetting the principal still deletes the file. A corrupt file therefore keeps a principal from being granted anything new in the run, until its data is removed or the file is repaired; reading it as empty and overwriting it would have lost its rows silently.

## A grant the manifest no longer covers leaves the disk

The first registration of a session also rewrites the file without what the manifest (and, before
it, a pinned one) no longer covers (`dropUnfitting`), so disk and ledger agree: an entry left
there would come back with no question under a later manifest that asks for it again. The pinned
pass alone writes nothing.
