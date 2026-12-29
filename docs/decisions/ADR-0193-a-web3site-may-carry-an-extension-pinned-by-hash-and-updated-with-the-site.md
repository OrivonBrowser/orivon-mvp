# ADR-0193: A Web3site may carry an extension, pinned to its package by hash and updated with the site

- **Status:** proposed
- **Date:** 2026-10-31
- **Type:** security
- **Decided by:** AI recommendation; the owner decides at the release of the Integrations work

## Decision

A Web3site declares a browser extension as an integration of type `extension`: the path of a CRX3 package among its files and the
SHA-256 of that package. Adding it from the site is the extension's own install question, the one a Web Store install draws, with
its rows in the colours of how far the extension reaches and the Web3 Score of the copy. The browser installs the package only
when the bytes it read from the files the person was shown hash to the declared value and carry the developer's proof. The
extension is registered in the extensions' own registry with the site, the declaration and the hash as its source; no row, record or bundle pin
is written under `<origin>#<id>` among the integrations, and the extension keeps only its own `chrome-extension://` row.

The extension follows the site. When the standing look at the site finds that the declaration pins another hash, the new package
must be the same extension (the same developer key) and not an older version. A version that asks for no more than the installed
one (the hosts, the standard codes and the permissions that carry a warning, as an update of any extension is compared) is
installed and the person is told. A version that asks for more draws the full install question again;
Cancel keeps the version that runs and records the hash that was declined, so the same file is never asked about twice, and a
later file is asked about afresh.

Who publishes the site is recorded when the extension is added. If the account that controls the name is another one, the
extension stays at the version the person accepted and the page of the extension says why; nothing is asked and there is no way
to accept the new publisher. Removing the extension and adding it again from the site asks the install question for what the
site carries then.

The copy a site carries never replaces an extension installed from anywhere else, and a private window installs nothing.
Removing the site's integrations does not remove the extension, and removing the extension does not touch the site. The Delete of
the site lists the extension beside the site's integrations and removes it only when the person ticks it
(`ADR-0212-deleting-a-web3site-lists-what-it-added-to-the-browser-and-removes-only-what-is-ticked`).

## Context

An extension is the one kind of integration whose code is not Orivon's own: the browser loads a package into its extension host
and gives it the reach its manifest asks for. People want a site, a project or a community to say "this is the content blocker we
run" and to keep that copy current with the site, without the Web Store as the only source. The Web Store path pins nothing to
a site, and the integrations' install path runs code in Orivon's hosts, which an extension is not.

## Alternatives considered

- **A row among the integrations, with grants of its own.** Rejected: an extension already has an install question, an on and off
  state, a choice for private windows and a registry that survives a restart. A second row would hold a second copy of each, and
  the two could disagree about whether the extension is on.
- **Pin the whole site and take the package from the bundle, with no hash of its own.** Rejected: the pin of a bundle moves with
  every page the site edits, so it cannot say that the extension did not change. A hash per file says exactly that, and
  "the declared hash changed" is the one test an update needs.
- **Require the Web Store's publisher proof.** Rejected: a copy a site carries is outside the store by construction. The
  developer's proof is what keeps an extension the same extension from one version to the next, and the hash and the Web3
  Score of the copy are what the person judges it by.
- **Let a new publisher be accepted, as for the other integrations.** Rejected: accepting would hand the new owner the update
  channel of code that runs in the person's pages. Adding the extension again shows the install question for the file the
  new owner serves, which is the same decision with its rows in front of the person.
- **Replace an extension the person installed another way when a site carries it.** Rejected: whoever delivered the extension
  keeps its updates, and a site that could take over the channel of a store copy would make an install from the store a
  weaker promise than it is.
- **Install an update that asks for more, noting it afterwards.** Rejected: the install question is what the person agreed to,
  and a wider reach is a new agreement.

## Reasoning

Everything that makes this safe is something the browser already does for extensions: the install question and its colours, the
comparison that decides whether an update asks again, the developer's key as the identity of the extension, and the record of
who publishes a site. The new part is only the source (a file among the files of a verified bundle, pinned by its hash) and the
rule that follows from it: the site cannot change what runs except by declaring a new hash, and a declared hash cannot widen what
the extension may do without the person agreeing again. The refusals that look strict (no replacing, no older version, no way
to accept a new publisher) each close a path by which a site could take an extension that the person had not agreed to take.

## Consequences

- A person whose site changes hands follows no new versions of the extensions it carried until they remove the extension and add
  it again. The page of the extension says so, and the old version keeps running.
- A site that stops declaring its extension leaves the copy as it is, at the version it was added at.
- A version that is declined is remembered by its hash in the registry, so a site that publishes the same declined file again
  draws no new question, and a site that publishes a different file draws one.
- The registry's `source` and `updater` records gain a kind (`site`); a build that does not know the kind sets the whole registry
  aside as not well-formed and starts empty, so an older build must not be started on a profile that holds one.
- A site that carries an extension has a file in its bundle that the person never opens as a page, so the extension's size is
  bounded by the largest file a bundle may hold.

## Reversibility

- **Cost to reverse:** moderate. The declaration type exists for every site that has declared one, and the registry gained a kind
  that profiles on disk may hold.
- **What would make us revisit:** a site that needs to rotate its developer key, or a first request for a way to accept a new
  publisher of an extension without removing it.
