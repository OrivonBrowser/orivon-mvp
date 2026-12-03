# `integrations/`: the marks beside the built-in integrations

Each mark names the service a built-in integration is, or the feature of Orivon's own it is, and is shown for nothing else:
beside the row on `orivon://settings/integrations`, on the page of one integration, on its Health card, in the Libraries and Accounts
lists, in the load order of Loading and the list of Models, in the list of search engines of Settings, beside a built-in
extension that is taken away, and on the cards of the Available networks popup. The marks belong to their owners; none is changed beyond scaling and, where
the table says so, drawing on a plate.

A built-in names its mark by the id of the file, without its extension (`src/main/integrations/builtins/marks.ts` lists them);
`pages/shared/service-icon.ts` maps each id to its file and draws the letter tile for a row that names none. An installed
integration names no mark: the icon its declaration names is vetted in main and never takes the place of one of these, which
`src/main/integrations/builtins/mark-digests.ts` guarantees by holding the digest of every file here and in
[`../tunnels/`](../tunnels/README.md); a unit test fails for a file it lacks, so a new mark is added there with its file. A PNG stays under 4 KiB, so the build inlines it; an SVG is
minified and carries no script, no address to fetch and no foreign content, which `pages/shared/tests/service-icon.test.ts`
checks. Nym's mark is the one the tunnel list bundles ([`../tunnels/`](../tunnels/README.md)).

A mark that vanishes on one theme is drawn on a plate in its own file: `swarm.png` (black hexagons on a light plate) and
`qwant.png` (white on a dark plate).

| File | What it is and where it came from | Licence or terms |
|---|---|---|
| `anthropic.png` | The Anthropic mark: `https://www.anthropic.com/images/icons/apple-touch-icon.png`, the app icon of the company's own site, scaled to 64 px | The site states no terms; shown only to name Anthropic, the service of an API key |
| `arweave.png` | The Arweave "a": `https://www.arweave.org/favicon-183x183.png`, the icon of the project's own site, scaled to 64 px | The site states no terms; shown only to name Arweave, on the stand-in of its record type |
| `bing.svg` | The Bing "b" in blue: `Bing_Fluent_Logo.svg` on `https://commons.wikimedia.org/wiki/File:Bing_Fluent_Logo.svg`, which Commons tags as a public-domain text logo, with the trademark notice | The logo is Microsoft's trademark; shown only to name Bing Search |
| `bitcoin.png` | The Bitcoin logo: `img/icons/logo_ios.png` in `https://github.com/bitcoin-dot-org/bitcoin.org`, read at `1adece70c56e5e9f793ccff699b260bbe5c7090a`, scaled to 64 px | The repository is MIT (`LICENSE`); the file states no further terms |
| `bittorrent.png` | The BitTorrent "B": `https://cdn-assets.bittorrent.com/knowledge-panel/BitTorrent_Logo_Black_Block.png`, the logo the project's own site (`https://www.bittorrent.com`) names for search engines to show beside it, drawn on white and scaled to 64 px | The site states no terms; shown only to name BitTorrent, on the stand-in of its record type |
| `boltz.svg` | Boltz's icon: `public/boltz-icon.svg` in `https://github.com/BoltzExchange/boltz-web-app`, read at `9cc7b2ab368148f9a74f4a90db97bdd426c39751` | The code is AGPL-3.0 (`LICENSE`); the mark belongs to Boltz |
| `brave.svg` | The Brave lion, without the word mark: `https://brave.com/static-assets/images/brave-logo-sans-text.svg`, the file `https://brave.com/brave-branding-assets/` draws, where Brave publishes its logos and brand guidelines for download | Brave's branding assets page; shown only to name Brave Search |
| `chainlink.svg` | The Chainlink symbol in blue: `Chainlink-Symbol-Blue.svg` from `https://chain.link/brand-assets` | The page asks that the logo not be placed on top of other objects, with a margin round it, and that Chainlink's trademark guidelines be followed; shown alone, with its own margin |
| `claude.png` | The Claude mark: `https://claude.ai/apple-touch-icon.png`, the app icon of the service's own site, scaled to 64 px | The site states no terms; shown only to name the Claude Code of the person's own computer |
| `duckduckgo.svg` | The DuckDuckGo duck: `DuckDuckGo Logo- Dax Solo.svg` in `DuckDuckGo-Brand-Logo.zip` (`https://staticcdn.duckduckgo.com/press/DuckDuckGo-Brand-Logo.zip`), which `https://duckduckgo.com/press` offers as its press materials | The zip holds DuckDuckGo's brand guidelines; shown only to name DuckDuckGo |
| `ecosia.png` | The Ecosia tree: `https://www.ecosia.org/apple-touch-icon.png`, the app icon of the search engine's own site, scaled to 64 px | The site states no terms; shown only to name Ecosia |
| `ens.svg` | The ENS symbol in blue: `https://ens.domains/assets/brand/mark/ens-mark-Blue.svg`, from `https://ens.domains/brand` | ENS's trademark guidelines (`https://ens.domains/legal/trademark-guidelines`) let anyone use the name and logos without asking in an app that works with ENS, to refer to the real ENS, and forbid implying that ENS endorses it |
| `ethereum.svg` | The Ethereum diamond in purple: `public/images/assets/svgs/eth-diamond-purple.svg` in `https://github.com/ethereum/ethereum-org-website`, read at `c362ca84b53659a924d360ac02ca5a99987cacb3`, listed as "ETH diamond (purple)" on `https://ethereum.org/en/assets/` | The repository is MIT (`LICENSE`) |
| `explore.svg` | Orivon Explore's own icon (`apps/explore/site/icon.svg` in orivon-ports), the same file Orivon Featured draws (`SHARED_ICONS` in [`../../newtab/featured.ts`](../../newtab/featured.ts)) | Orivon's own |
| `gemini.png` | The Gemini star: `https://www.gstatic.com/lamda/images/gemini_sparkle_4g_512_lt_f94943af3be039176192d.png`, the `rel=icon` of `https://gemini.google.com`, scaled to 64 px | Google's brand guidelines (`https://about.google/brand-resource-center/`) govern the mark; shown only to name the Gemini API |
| `gnosis.png` | The Gnosis owl: `https://framerusercontent.com/images/FZ8vRzehBcEomECpCflFZNcIe0.png`, the `rel=icon` (light scheme) of `https://www.gnosis.io`, scaled to 64 px; `https://www.gnosis.io/media` is where Gnosis publishes its logos and brand guidelines | The page states no terms for the icon; shown only to name Gnosis Chain |
| `google.png` | The Google "G": `https://www.google.com/images/branding/googleg/1x/googleg_standard_color_128dp.png`, the icon Google serves for its own search, scaled to 64 px | Google's brand guidelines (`https://about.google/brand-resource-center/`) govern the mark; shown only to name Google Search |
| `helios.png` | Helios's icon: `https://helios.a16zcrypto.com/favicon-32x32.png`, the icon of the project's own site, unscaled at 32 px. The project's repository `https://github.com/a16z/helios` holds no logo file | The repository is MIT; the site states no terms for the icon, which belongs to a16z |
| `ipfs.svg` | The IPFS cube: `vector/ipfs-logo-vector-ice.svg` in `https://github.com/ipfs/logo`, read at `26a8332e2b1dc7e711561bc03f2e39e0c99e76f6` | CC-BY-SA 3.0 (the repository's README, `https://creativecommons.org/licenses/by-sa/3.0/legalcode`); the cube is IPFS's, credited to the IPFS project |
| `ledger.png` | The Ledger Live icon: `apps/ledger-live-desktop/build/icons/icon@256x256.png` in `https://github.com/LedgerHQ/ledger-live`, read at `abed962b08ca4b746f20192b28ce5b6c06a6c6a4`, drawn as a 96 px opaque tile; the same file Orivon Featured draws for Ledger Wallet (`SHARED_ICONS` in [`../../newtab/featured.ts`](../../newtab/featured.ts)) | The code is MIT (`LICENSE.txt`); the mark belongs to Ledger |
| `mempool.png` | The mempool.space icon: `frontend/src/resources/favicons/apple-touch-icon.png` in `https://github.com/mempool/mempool`, read at `d73fce27962d0b371148e19f5a505afeec215dff`, scaled to 64 px | The code is AGPL-3.0, which grants no right to the marks; the trademark policy (`https://mempool.space/trademark-policy`) allows naming the service with them as long as nothing suggests the project backs the product |
| `mojeek.svg` | The Mojeek "m": `https://www.mojeek.com/logos/icon_cc.svg`, among the "Mojeek Logos and Icons" that `https://www.mojeek.com/about/press/` offers | The page states no terms; shown only to name Mojeek |
| `nostr.png` | The icon of the Nostr site: `https://nostr.com/apple-touch-icon.png`, scaled to 64 px | The site states no terms; shown only to name Nostr |
| `ollama.png` | The Ollama llama: `https://ollama.com/public/apple-touch-icon.png`, the app icon of the project's own site, drawn on white and scaled to 64 px | The site states no terms; shown only to name Ollama |
| `openai.png` | The OpenAI blossom: `File:ChatGPT-Logo.svg` on `https://commons.wikimedia.org/wiki/File:ChatGPT-Logo.svg`, which Commons tags as a public-domain text logo, restricted as a trademark; OpenAI's own site refuses a fetch by program. Drawn in black on a light plate at 64 px | The logo is OpenAI's trademark; shown only to name OpenAI and the ChatGPT plan |
| `openrouter.png` | The OpenRouter mark: `https://openrouter.ai/apple-touch-icon.png`, the app icon of the service's own site, scaled to 64 px | The site states no terms; shown only to name OpenRouter |
| `orivon.png` | Orivon's own logo (`../logo.png`), scaled to 64 px | Orivon's own |
| `qwant.png` | The Qwant mark: `https://about.qwant.com/wp-content/uploads/2021/03/qwant-logo-square.svg`, drawn in its own white on a dark plate | The site states no terms; shown only to name Qwant |
| `shield.png` | The uBlock Origin shield: `src/img/icon_128.png` in `https://github.com/gorhill/uBlock`, read at `16901a94f871817348282e55ca48dc0c66c5dd7c`, scaled to 64 px | The code is GPL-3.0 (`LICENSE.txt`); the mark belongs to the project |
| `sqlite.png` | The SQLite feather: `art/icon-243x273.gif` in the project's mirror `https://github.com/sqlite/sqlite`, read at `4fb5a5ffadf9e9569ee9366e17bcf455f43bb9e3`, scaled to 64 px | The mirror states no terms for the artwork; the SQLite source is in the public domain |
| `startpage.svg` | The Startpage logomark: `startpage-logomark.svg` in the media kit `https://cdn.startpage-cms.com/startpageblog/wp-content/uploads/2024/10/startpage-media-kit-2.zip`, which `https://www.startpage.com/privacy-please/press` offers ("Logos, company details and imagery") | The page states no terms; shown only to name Startpage |
| `swarm.png` | The Swarm hexagons: `https://www.ethswarm.org/favicon.png`, the icon of the project's own site, scaled to 42 px on a light plate | The site states no terms; the mark belongs to the Swarm project |
| `thorchain.png` | The THORChain icon: the `rel=icon` of `https://thorchain.org` (`https://cdn.sanity.io/images/355nlzcp/production/c973725813bf6fcd1c3a0a37adf3252677529ace-512x512.png`), scaled to 64 px; `https://thorchain.org/brand-assets` offers the project's logos for download | The page states no terms; shown only to name THORChain |
| `uniswap.svg` | The Uniswap unicorn in pink: `Uniswap Brand Assets/Uniswap_icon_pink.svg` in `https://github.com/Uniswap/brand-assets`, read at `1d829912a8b1c154b700984f88baa83142ee1a1b`, "the official home for Uniswap's brand assets" | The README asks that the Brand Guide and the Trademark Policy (`https://uniswap.org/trademark`) be read before use; shown only to name Uniswap |
| `xai.png` | The xAI mark: `File:XAI_Logo.svg` on `https://commons.wikimedia.org/wiki/File:XAI_Logo.svg`, as Commons offers it; xAI's own site refuses a fetch by program. Drawn in black on a light plate at 64 px | CC BY-SA 4.0 for the file as Commons holds it, credited to the uploader there; the mark is xAI's, shown only to name xAI |

**Provisional terms.** The terms for showing the Google, Bing, Ecosia, Gemini, OpenAI, Anthropic, Claude, xAI, OpenRouter and
Ollama marks are not confirmed here (Ecosia's press page does not serve its download, and OpenAI's and xAI's sites refuse a fetch
by program, so theirs come from Commons). A published permission for this use settles each.

**Who names what.** A built-in row names its mark in `src/main/integrations/builtins/marks.ts`. Two tables beside it name a mark
for something that is no installable row: the stand-ins of the load order (`arweave.png`, `bittorrent.png`), which hold the
place of a record type no source gathers yet, and the kinds of connection of the Models page (`MODEL_KIND_MARKS` in
`src/main/standards/models-view.ts`: OpenAI and the ChatGPT plan, Anthropic, Claude Code, Gemini, xAI, OpenRouter, Ollama). The
marks of those two are not among the names an installed integration may not hold beside an icon of its own
(`src/main/integrations/icon-vetting.ts`), so a source of Arweave's or BitTorrent's type, installed later, keeps its own icon and
takes the place of its stand-in.

**Rows with no file.** A feature of Orivon's own shows `orivon.png`, never a third party's mark, so a standard shows it whatever
service its name carries. A server the person runs, whatever program it is, names no service and draws the first letter of its
name; so do an engine a site added or the person typed, and an installed integration that names no icon.
