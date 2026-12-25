# `src/loader/manifest/`: parsing and validating the manifest

**What lives here.** `manifest.ts` (parses and validates `/.well-known/orivon.json`) and
`declared-path.ts` (the check of one `entry` or `assets` path),
`capabilities.ts` (validates the `capabilities` sub-tree), `domain.ts` (the `domain` host grammar, and `otherDomains`, a list of hosts held to it), `support.ts` (`support.issues`, one https URL),
`web.ts` (`capabilities.web`), `embed.ts` (its `embed`) and `media.ts` (`capabilities.media`), split out of it (as `resources.ts`, `capabilities.resources`, is) under
Rule 2. `capabilities.clipboard` is still refused: it has no app door.

**What it depends on.** [`../../contracts/`](../../contracts/) and
[`../ddoc-declaration.ts`](../ddoc-declaration.ts) (the DDOC path constant `manifest.ts` reads).

**What it must never import.** `orivon-shim`, as the parent README says.

## Design notes

**An unknown top-level manifest field is ignored; an unknown field inside `capabilities` is
refused.** A top-level field grants nothing (`$schema`, `icons`, a field a later Orivon adds),
and the pinned manifest is parsed again at every start, so refusing one would lock out an app
another Orivon version installed; its name goes to `ignoredFields`, which `../fetch/bundle.ts`
logs. Every `capabilities` field asks for authority, and silently dropping one would install an
app that fails untraceably. `scripts/guards/manifest-parity.mjs` fails when the contract's and
the loader's key lists disagree.
