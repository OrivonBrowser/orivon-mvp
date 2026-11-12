# `test/apps/integrations/fixture-protocol/`: a site that offers a protocol for `fixproto://`

**What lives here.** `files/` is the bundle of a site whose one integration, `fix`, is a `protocol` for the scheme `fixproto`, hosted as a page. The
page (`protocol.js`) provides `PROTOCOL_0_1` from the table in `table.js` and reaches no network: `canonical` writes a name in lower case and refuses
one with an underscore, `mount` knows the names of the table (`hello`), and `read` answers a slice of a page, so the address `fixproto://hello/` reads one
page. It refuses what the standard's tests ask of a provider: a scheme it does not serve and a mount id it never minted. `config.js` names the
scheme served; `site.mjs` writes it with the manifest.

The options of `fixtureProtocolSiteFiles` name the app, the protocol and its scheme, so a second site can offer `fixproto` too; `lax` makes the page
answer a mount for any scheme, as a provider that failed a test would; `reserved` adds a second declaration for the scheme `https`, which no
integration may serve; `table` replaces the pages served.

**What it depends on.** Nothing at runtime beyond the page's own files.

**What it must never import.** Anything under `src/`.
