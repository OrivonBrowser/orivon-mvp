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

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
