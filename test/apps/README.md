# `test/apps/`: the apps the test suite serves

**What lives here.** The applications this repository's own end-to-end suites load from a URL:
[`fixture/`](fixture/), the minimal app the broker and loader tests drive,
[`freetube/`](freetube/), a YouTube frontend written as an ordinary Orivon app, and
[`app-update/`](app-update/), the app the update specs install at a `.eth` name and then move the
name away from, and [`webauthn-rp/`](webauthn-rp/), a relying party that registers a passkey and signs in with it, checking every
step with WebCrypto. Each carries its own `README.md`. The folders under [`integrations/`](integrations/) are the sites and
components the Integrations specs serve: among them [`dashboard-fixture/`](integrations/dashboard-fixture/), a site that offers a dashboard,
[`agent-fixture/`](integrations/agent-fixture/), a site that offers an AI agent whose page is the seal probe's,
[`widget-fixture/`](integrations/widget-fixture/), a site that offers two widgets (and a long page that places one), shown in a dashboard's page and in Orivon's own new tab,
[`libraries/`](integrations/libraries/), the shared `add` module and a component that links a library (a SHA-256 component and the integration that imports it),
and [`library-a/`](integrations/library-a/) and [`library-b/`](integrations/library-b/), two sites that declare `add`, and
[`sqlite-consumer/`](integrations/sqlite-consumer/), a site shaped as a port that opens a database through the shared SQLite engine,
[`extension-carrier/`](integrations/extension-carrier/), a site that carries a browser extension and pins its package by hash,
[`panel-fixture/`](integrations/panel-fixture/), an Account whose panel the confirmation sheet draws,
[`hid-fixture/`](integrations/hid-fixture/), an Account that asks for USB devices and has a panel that connects one,
[`camera-fixture/`](integrations/camera-fixture/), an Account that declares the camera and has a panel with one button for each question a panel may be asked (video, video with audio, audio, the screen, video from a frame),
[`test-account/`](integrations/test-account/), an Account that keeps its keys in its own page and signs Nostr events,
[`ledger-account/`](integrations/ledger-account/), an Account whose keys stay on a Ledger and that signs Ethereum payloads through its USB interface,
[`crypto-fixture/`](integrations/crypto-fixture/), a Crypto that answers the rules of Nostr and holds no key,
[`list-fixture/`](integrations/list-fixture/), an Address list that names one Ethereum path template and holds no address,
[`onthefly-crypto/`](integrations/onthefly-crypto/), a site that brings the support of its own coin, which uses the person's account and runs for that site alone,
[`swap-facilitator/`](integrations/swap-facilitator/), a payment facilitator that prices a swap of Ether into USDC through a node of its own site, installed beside that node,
[`scripted-model/`](integrations/scripted-model/), two copies of a language model that answers `LLM_0_1` from a script (plain text, a tool call, every stop reason, a slow item, a failure before the first item and one after it) and a page that declares the code in its `uses` and reads a streamed answer,
[`page-reader/`](integrations/page-reader/), an integration that declares `WEB_FETCH_0_1` in its `uses` and reads the page at an address it is given as text, answering the page or the code of the error that ended the call,
[`fixture-protocol/`](integrations/fixture-protocol/), a protocol for the scheme `fixproto` that serves the pages of a table in its bundle with no network,
[`fixture-link-scheme/`](integrations/fixture-link-scheme/), a site that declares a `link-scheme` for `fixlink` and keeps each link the browser sends its page,
[`ethfs-site/`](integrations/ethfs-site/), the EthFS Web3site: a page that uploads files and folders, shows the tree of what was uploaded and opens real files by pointer, with a copy of the EthFS integration it carries,
[`web2-resolver/`](integrations/web2-resolver/), a name resolver that answers `NAMES_0_3` with the address of a server for the names of a table, for `*` or for a top-level domain the internet's DNS answers,
[`own-code-site/`](integrations/own-code-site/), a site that defines a standard code of its own and brings the node that answers it (the node may run on the fly), and
[`series-site/`](integrations/series-site/), a page that sends a series of Ethereum transactions through `ETH_0_1`, reads it by the id it kept and stops it.

**What it depends on.** `orivon.*` at runtime, and nothing else.

**What it must never import.** Anything under `src/`. These are ordinary URL-delivered apps and
hold zero silent privileges -- if one needs a path a third-party app could not take, the genericity
test fails.

Ported third-party applications are not here; they are built in `orivon-ports` (`ADR-0020`).
