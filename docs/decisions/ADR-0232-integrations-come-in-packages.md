# ADR-0232: Integrations come in packages

- **Status:** proposed; the global uniqueness of a package name is *provisional*
- **Date:** 2026-11-16
- **Type:** architecture / security
- **Decided by:** owner (a package is one offering origin; its name is Android-style, the manifest's reverse-DNS `id`, held by the first origin that installs it on a browser; `orivon.` names are the browser's own; a name under the origin's reversed host is verified; a package may carry a GUI of its own); AI recommendation accepted by default for the rest
- **Builds on:** [ADR-0160](ADR-0160-integrations-have-their-own-internal-page.md) (the Integrations page), [ADR-0176](ADR-0176-integration-updates-and-publisher-change.md) (an update by the same publisher)

## Decision

One origin that offers a manifest is one **package**, however many integrations of however many types the manifest
declares (IPFS is a node, a Loader and a protocol at once). The package has a name, a description and, when it
carries one, a page of its own.

- **The name is the manifest `id`,** written as Android writes a package name: 2 to 8 labels of lower-case letters,
  digits and hyphens, none starting or ending with a hyphen, at most 120 characters. An `id` that is not such a name
  (a title, upper case) is replaced by the origin's reversed host (`org.uniswap.app` for `app.uniswap.org`; an origin
  that is an address, a host without a dot or a port that is not the scheme's own starts with its port).
- **A name belongs to the first origin that installs it on a browser.** Only that origin installs or updates a package
  of that name; another origin that declares it is refused, with words that name the holder. The hold lasts while the
  origin holds an integration on the browser: removing the last integration of a package frees its name.
- **Names that start `orivon.` are the browser's own.** An installed manifest never takes one, and an `id` under the
  prefix is replaced by the reversed host. An `id` whose first label is a number is replaced too: only an address or a
  port derives such a name, so no manifest can take what an origin's own name would be.
- **A name equal to the origin's reversed host, or under it, is verified** (an https origin only). The mark shows that
  the name says the origin it came from; it is never a grant and never replaces the origin, which still keys storage,
  the session partition, the grant ledger entry and the derived identity key.
- **`Manifest.package`** describes the package: `summary`, `description`, `picture`, `gui` and `homepage`, each
  optional and bounded (`PACKAGE_LIMITS`). The `picture` is vetted by content as an integration's icon is.
- **`package.gui` is a page of the package's bundle.** The browser shows it at `orivon://integrations/GUI/<name>`, and a
  website links to it as `orvint://GUI/<name>`: a scheme kept apart from `orivon://`, for which nothing but that one
  path does anything. Every page that shows a package shows its origin beside it.
- **A network-node Standard module carries `nodeKind`:** `price`, `network`, `chain` or `other` (absent reads as
  `other`), which is how the Nodes list is grouped. Another value is refused, and so is the field on a module of
  another kind.

## Context

Nothing named the group. A manifest's integrations were registry rows that shared only the `<origin>#<id>` prefix of
their ids, and the built-ins were loose rows, so the Integrations page could not say "IPFS" with what it does, who
offers it and where its page is. The manifest `id` was documented as informational and cited a threat that is about
navigation. Giving the group a name raises the question of two origins claiming one, which a browser with no registry
of names has to settle itself.

## Alternatives considered

- **A name derived from the host alone.** Rejected: a site with several packages could not name them, a person could
  not follow a package to a new host, and the host says nothing a person reads. The reversed host stays as the name of
  a manifest that gives no usable `id`, and as what a name is verified against.
- **A first-come name with no origin hold.** Rejected: whoever arrives second under a name would update or replace the
  first, so a package name would be a way to take over an installed package. The hold makes the name the first
  origin's on this browser.
- **A name checked against the origin's reversed host only.** Rejected: it refuses the legitimate case of a publisher
  that names its package after a brand, not its host, and gives a site on a shared host no way to name two packages.
- **Letting `orvint://` open any internal page.** Rejected: a website could then reach pages that act. One path that only
  shows a page and acts on nothing without a press is a link a website may carry.

## Reasoning

The origin already identifies who serves an integration. Naming the package after what the origin declares costs nothing
new for the publisher, and holding it by origin costs the browser one lookup at install. A squatter that arrives first
holds only the name on that person's browser, and every page that shows a package shows its origin, so a squatted name
reads as another origin's.

## Consequences

- A name is held per browser, not globally: two browsers may hold one name for two origins. Nothing in a name's
  meaning crosses browsers.
- A publisher that moves origin cannot update the package under its old name from the new one: it is a new package.
- The name an origin derives leaves out the scheme, so the two schemes of one host and port number (`http://host:8443`
  and `https://host:8443`, or `https://127.0.0.1` and `http://127.0.0.1:443`) derive one name: the first to install holds
  it and the other is refused with words that name the holder. Both are the same host's, so nothing is taken from anyone.
- Removing the last integration of a package releases its name; nothing else does.
- Official network-node modules are re-pinned (`nodeKind` is in the file they are hashed as).

## Reversibility

- **Cost to reverse:** moderate. A name written in a manifest, in a link as `orvint://GUI/<name>` and held by an origin on
  a person's browser outlives a change; the `package` block and `nodeKind` are optional, which an older browser ignores.
- **What would make us revisit:** a second community catalogue exists and has a view on whether names are unique across
  browsers (*provisional* until then); or a package name is squatted in a way the origin shown beside it did not make
  visible.
