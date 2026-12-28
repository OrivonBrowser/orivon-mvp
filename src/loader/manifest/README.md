# `src/loader/manifest/`: parsing and validating the manifest

**What lives here.** `manifest.ts` (parses and validates `/.well-known/orivon.json`) and
`declared-path.ts` (the check of one `entry` or `assets` path),
`capabilities.ts` (validates the `capabilities` sub-tree), `domain.ts` (the `domain` host grammar, and `otherDomains`, a list of hosts held to it), `support.ts` (`support.issues`, one https URL),
`address-patterns.ts` (the port range and host:port grammars of `net`), `web.ts` (`capabilities.web`), `embed.ts` (its `embed`), `media.ts` (`capabilities.media`), `resources.ts` (`capabilities.resources`), `presence-capabilities.ts`
(`capabilities.secrets`, `trust` and `fetch`, each declared by presence),
the last five split out of it under Rule 2, `app-flags.ts` (`consentGranularity` and `crossOriginIsolated`) and `package-info.ts` (`package`, the block that describes the origin's package). The three integration fields are `integrations.ts` (the common members, the Account type and
`declarationHashOf`), `integration-types.ts` (the other seventeen types), `crypto-members.ts` (the doors, the assets and the sends of a Crypto), `door-members.ts` (the values, the connection and the older ways to ask a door may declare), `quiet-door.ts` (what a door answers a site that holds nothing), `integration-values.ts` (the value checks they
share), `name-call-contracts.ts` (the `contracts` a name resolver declares), `standards.ts` and `widgets.ts`. `capabilities.clipboard` is still refused: it has no app door.

**What it depends on.** [`../../contracts/`](../../contracts/),
[`../ddoc-declaration.ts`](../ddoc-declaration.ts) (the DDOC path constant `manifest.ts` reads),
[`../../standards/record-types/`](../../standards/record-types/) (the record types a `data-gathering` entry may list) and
[`../../standards/canonical-json.ts`](../../standards/canonical-json.ts) (the text a declaration is hashed as) and
[`../../integrations/library-ref.ts`](../../integrations/library-ref.ts) (the library id grammar) and
[`../../protocols/protocol.ts`](../../protocols/protocol.ts) (the scheme grammar and the loading-screen limits a `protocol` entry is read by) and
[`../../standards/dns-name.ts`](../../standards/dns-name.ts) (the one rule for a written name: `domain`, `otherDomains` and a declaration's `address` and `feed` are read by it, which refuses the top-level domains of `reserved-top-level-domains.ts`) and
[`../../protocols/reserved-names.ts`](../../protocols/reserved-names.ts) (the schemes a `protocol` entry may not take) and
[`../../wallet/key-list.ts`](../../wallet/key-list.ts) (the path grammar and the longest template an `address-list` entry's `paths` are read by).

**What it must never import.** `orivon-shim`, as the parent README says.

## Design notes

**An unknown top-level manifest field is ignored; an unknown field inside `capabilities` is
refused.** A top-level field grants nothing (`$schema`, `icons`, a field a later Orivon adds),
and the pinned manifest is parsed again at every start, so refusing one would lock out an app
another Orivon version installed; its name goes to `ignoredFields`, which `../fetch/bundle.ts`
logs. Every `capabilities` field asks for authority, and silently dropping one would install an
app that fails untraceably. `scripts/guards/manifest-parity.mjs` fails when the contract's and
the loader's key lists disagree.

**What an integration field does with an entry it cannot use.** A malformed entry of a type this build knows
rejects the manifest, as a malformed capability does: the publisher learns at install which member is wrong.
What is skipped instead is an entry this build cannot read in full, each as a note in `ignoredIntegrations` that
`../fetch/bundle.ts` logs: an entry of a type this build does not know (a later Orivon may add one), an entry with a
member its type does not have, or a record type, hosting, tunnel kind or key-holding value this build lacks, an entry
whose `id` or `name` is past `INTEGRATION_LIMITS`, and, for the whole field, more entries than `INTEGRATION_LIMITS`
allows. Declaring grants nothing and the pinned manifest is parsed again at every start, so refusing such an entry would
lock out a site another Orivon version installed; a skipped entry is never loaded, so it cannot load in part. The same
holds for a widget with a member this build lacks. The `capabilities` of an `account` go through the site's own reader; the type refuses a network member, the microphone and the screen. A path is checked as `entry` is and must stay inside the bundle; that it is also listed in
`assets` is not checked here, because membership is the fetch step's job.

**The `contracts` of a name resolver are read for their form only.** `name-call-contracts.ts` reads exactly the members
`NameCallContract`, `NameCallFunction` and `NameCallRead` have (the parity guard checks the key lists), with each address and code hash in lower-case
hexadecimal, so the one declaration has one hash. A member this build does not know, or a shape, part or kind it lacks, skips the entry
(a later Orivon may add one); a value of the wrong form rejects the manifest. The loader keeps only a generous cap on how long a list may be
(`MAX_LIST`). Which contracts may be declared, how many, which functions and whether the chain bears them out is the install's
(`src/main/integrations/conformance-at-install.ts`), so a limit changes in one place.

**A pinned manifest is read again leniently** (`parseManifest(text, { pinned: true })`, used for the pinned
bundle at serve time, in the update decision and for a consent kept across a restart). An earlier build ignored
`integrations`, `standards` and `widgets` it did not understand and held `domain` and `otherDomains` to a looser name
rule, so a site could have pinned a manifest this build refuses at install (`"widgets": []`, `"standards": "IPFS_0_1"`,
a search engine over http, a `domain` under `.test`). Refusing it would lose the pin: the app would stop being served and
its quota and socket limits could not be compared with an update's. In this mode every `reject` inside those three fields
drops the field, or the one integration entry, and lists a note in `ignoredIntegrations`; a refused `domain` or
`otherDomains` is dropped whole with a note, and an app with no `domain` has no home, so its manifest binds no judged level to it; every
other field stays strict, but for a name that is a file and a folder only on a disk that folds case (`file-tree.ts`): these files are on
this one already. Install-time reading is unchanged.

**A `worker` declaration is held to what a Worker can do.** Only the types that draw no page and hold nothing a host of its own guards may be
hosted so, it names its script in `entry`, and `capabilities`, `background`, `panel` and `runner` beside it refuse the manifest, each with
words. It cannot be `package.guiHost`, which names a declaration that runs a page.

**`declarationHashOf` hashes the validated declaration, not the manifest text.** Its input is the canonical JSON
(`../../standards/canonical-json.ts`) of what this parser returned, so key order and whitespace in the manifest do not
change it, and a member this build drops cannot either. What an update changes in these hashes is
`../update-route.ts`'s `integrationsChangedBetween`, and what a declaration asks for beyond the one the person
installed is its `integrationWideningFrom`. `effectiveHosting` is how a declaration runs once the type's default
is applied: two declarations differ in hosting only when it differs.
