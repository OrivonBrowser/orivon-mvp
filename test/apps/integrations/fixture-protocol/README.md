# `test/apps/integrations/fixture-protocol/`: a site that offers a protocol for `fixproto://`

**What lives here.** `files/` is the bundle of a site whose one integration, `fix`, is a `protocol` for the scheme `fixproto`, hosted as a page. The
page (`protocol.js`) provides `PROTOCOL_0_1` from the table in `table.js` and reaches no network: `canonical` writes a name in lower case, refuses
one with an underscore and spells `hi` as `hello`; `mount` knows the names of the table (`hello`, `liar`), answers a problem for `down` (unavailable),
`locked` (refused) and `odd` (unsupported), and takes its time over `slow`, sending a line per step; `read` answers a slice of a page with the status and headers
the table gives it. The address `fixproto://hello/` reads one page, and `hello` also holds a 301, a 302 to an address of the scheme, a 404 and a 500
with bodies, a 204, a page that sets every header a provider must not be able to set, a page whose own policy narrows the core's, a body made of
what the query says, a sized 3 MiB body and one of 1.5 MiB that does not say its size; `liar` answers what no provider may. It refuses what the standard's tests ask of a provider: a scheme it does not serve and a mount id it never minted. `config.js` names the
scheme served; `site.mjs` writes it with the manifest.

The options of `fixtureProtocolSiteFiles` name the app, the protocol and its scheme, so a second site can offer `fixproto` too; `lax` makes the page
answer a mount for any scheme, as a provider that failed a test would; `reserved` adds a second declaration for the scheme `https`, which no
integration may serve; `onTheFly` marks the protocol to run for the pages its site opens, with no install; `capabilities` is the `capabilities` the protocol declares (none by default: it holds no network); `slowMs` sets how long `slow` takes (it serves the table's `slow` mount when the table holds one, `hello` otherwise); `loadRows` gives the protocol a row under "Load sites from" (`FIXTURE_ROW` in `site.mjs` is one, of the record type `ethfs`) and
`rowIdentity` makes the page report `ethfs:<hex>` for the address a record names (`FIXTURE_ROW_POINTER`, whose page `table.js` holds); `table` replaces the pages
served. `readsEndpoints` and `endpointProbe` make it a reader of the servers other integrations bring (`FIXTURE_ENDPOINT_ROW`, a row for the records of Arweave, read by a protocol that holds the scheme `arw`): at a mount that serves such a row the page reads that server through the row's `endpoint.fetch` (a path, an address of `otherOrigin`, a path that redirects) and shows what each read came to; `../endpoint-row-site/` brings the server. `files/links.html` is a page of the site with a link, a second link and a button that `window.open`s, each to an address of the scheme.

`pointer` makes a name the table does not hold point at content that can move (`files/pointer.js`): the page asks the source that `pointer-source.mjs` runs (`startPointerSource()`: a loopback server whose answer a spec changes with `setUpdates(name, updates)`, holds back with `hold()` and lets go with `release()`, and whose `requests` and `answered()` say what it was asked and what it gave) for the newest update of the name and for its files, checks the files against the content name the update carries, and keeps the newest update followed, for each space the name is opened in, in its own IndexedDB. The protocol's `capabilities` must name the source (`connectCapabilities(source.url)`). A name visited before opens at once from the copy kept for its space, read back and checked again, with the version `update-<index>` and whatever the source answers; one look for a newer update runs behind it, and once it has found one the page's reads say `newer`, while the mount in hand goes on reading the update it opened with. The highest index followed in a space is its floor, so an update below it is never taken, and a copy that fails its check is deleted. `window.POINTER.kept()` lists what the page has kept (space, name, index, content name) and `window.POINTER.spoil(space, name)` makes the copy of a name fail its check, for a spec that drives the page with `inProtocolPage`.

**What it depends on.** Nothing at runtime beyond the page's own files; with a `pointer`, the source a spec starts from `pointer-source.mjs`.

**What it must never import.** Anything under `src/`.
