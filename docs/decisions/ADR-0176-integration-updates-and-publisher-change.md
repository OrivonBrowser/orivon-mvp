# ADR-0176: A new version that asks for more is asked about once for the site; a new publisher stops its integrations until the person accepts

- **Status:** accepted
- **Date:** 2026-10-29
- **Type:** security
- **Decided by:** owner for the rule that a change of the name's owner or of the key behind its content stops the integration until the person accepts, and for one question for a whole site; AI recommendation for the baseline, the stop and the order of an update
- **Builds on:** [ADR-0157](ADR-0157-integration-grant-and-per-profile-registry.md) (the record of what the person accepted, one pinned bundle for each offering site), [ADR-0056](ADR-0056-an-installed-app-at-a-name-moves-only-when-the-person-accepts.md) (the site's own update; it moves the site's pin and never the integrations' bundle)

## Decision

Integrations keep their own look at the site that offered them.

- **The look is over the origins integrations were added from.** The standing watch lists every origin that has an installed
  integration, whether or not a tab of it is open, once a minute after the start and then every interval. The look goes by the
  route the site itself takes: its files, its name and its publisher are read through the tunnel of a site that has one, and
  through the browser's while the whole browser is on one. Nothing is read around a tunnel, and one that is down leaves the look
  unmade.
- **An update is measured against the declaration the person accepted.** Each installed integration holds that declaration in its
  rows. The offered one is compared with it (`integrationWideningFrom`), never with the site's pin, which moves with every version
  the site installs. A version that adds a background run, another way of running, a code, a namespace, scheme, kind, leg or output,
  an address to reach, keys, a device filter, a panel, or another definition of a standard asks again. An integration that is another
  type under the same id asks again under its own name. An id the site added is offered through "Brings its own", never installed by
  an update.
- **The install's refusals run again on the offered declaration.** A version that fails one (a reserved namespace, a bare code a
  third party may not define, an egress-type ban, a cycle, a revoked declaration) is never offered. An installed integration
  that runs from the site's files and that the site no longer declares refuses the whole update: nothing declares how to test it
  over the new files, so the person removes it first.
- **One question for the site.** "Update <name>?" lists only what is new, under the name of the integration it belongs to, with
  "Keep the old version" and "Update". "Update" moves every installed integration of the site together, because they share one
  bundle; "Keep the old version" changes nothing, and is remembered for that version of that site only: a further move of the
  name asks again, and the site's own update keeps a record of its own, so declining one never silences the other. The record goes
  with the site's last integration, with Delete and with Clear data. A panel that is closed answers nothing and asks again at the
  next look.
- **The move is all or nothing, in an order that leaves the least to mend.** The new files are fetched beside the pinned ones and
  every integration is checked on them first; the hosts of the site stop (a host of an integration of another type ends and its
  session is cleared, as a removal does); standards are replaced, and a code whose definition changed loses every grant on it; the
  bundle is pinned; code grants, records and rows follow, the rows last. The press moves the version that was asked about: when
  the name moved while the question was open, it is asked again.
- **The files a record names stay until none does.** Pinning a bundle keeps the tree it replaces on disk, beside the new one, for as
  long as any record names its hash, and drops it once none does (after the move, at the next pin, at a removal and at each start).
  A step that fails after the pin puts the old tree back and the hosts start again, so the records still find what they name; a
  start that finds the records naming a tree other than the pinned one puts the named tree back.
- **An integration that runs as a page is tested over the new files, pinned for the purpose.** The hosts of the site stop, the new
  bundle is pinned, and each node is started in a host of its own, under an identity of its own so that ending it clears nothing the installed node stored, over it and put through the tests of its codes, as an install does.
  A node that fails leaves the old files pinned and every record as it was, and nothing of the site is updated.
- **A new namespace of a name resolver asks for a restart.** Chromium maps names once, at launch, so an update that gives a resolver
  a namespace the person had not accepted offers the restart an install of a resolver offers, for the namespaces it added.
- **The publisher is a baseline, recorded when an integration is added.** For a `.eth` name it is the account that controls the name
  (the owner the NameWrapper holds when the registry names the wrapper, so a sale inside the wrapper is seen) and, when the contenthash
  is an IPNS key, that key, both read through the verifier at the newest block the light client has verified. For a site
  served from a DNS name under `ipns` it is the IPNS key its DNSLink names, as DNS says it (the first such value in DNSLink's sort order), which nobody proves. A
  site served from an `ipfs` or `bzz` address, or from an IPNS key, is `fixed`; every other address, and a DNS name whose DNSLink names content
  and no key, is `unobservable`. Every later look is compared with this record and nothing else.
- **A change stops the integration.** Another account or key records "stopped" in the integration's record: its rows read as off,
  so the router, the registry's providers and the launch of Background execution all skip it; its host is stopped and not started
  again; the health card reads "Needs your OK: new publisher" with Review and Remove. A record with no baseline, or one whose read
  could not be proven when the integration was added, is stopped at once as "publisher not recorded", and the install ends with a notice that names what is held off and where to accept it. A read that could not be proven
  at a later look stops nothing, and offers and moves nothing: the site's integrations stay as they are until a proven read
  comes back, and an update the person pressed meanwhile is refused with a notice. A `.eth` name whose pointers no proving node
  checked is not updated either. A private session runs the same look and records a stop in memory, and offers no version.
- **Review records a read taken at that moment.** The question shows the account that was recorded and the one read now; once
  accepted, the read is taken again, and it is recorded only if it is the one the question showed. While no proven read can be taken
  the integration stays stopped and says why.

## Context

Spec moment 3 says a change of the name's owner or of the key behind its content counts as a new publisher and stops the integration
until the person accepts. Detecting a change needs a baseline: the site's pin cannot be one, because Trust & Force moves it without
verification, and no owner read existed. The loader's facts for an update were measured against the pin, so a widening the person
had declined, or one hidden by a skipped version, was reported as nothing new; they are now measured against the accepted declaration.
The integrations of a site share one bundle, so an update of one is an update of all.

## Alternatives considered

- **Compare the owner with the site's pin.** Rejected: the pin moves with every version, and with Trust & Force without any check.
- **Read the registry's owner only.** Rejected: a wrapped name keeps the NameWrapper as its registry owner when it is sold.
- **Take the owner from an unverified RPC.** Rejected (T28): a node that lies would stop an integration, or hide a sale. The read
  goes through the light client's proof, and an answer it did not prove is no answer.
- **Leave a DNSLink unobserved.** Rejected: the key behind a DNS name is the one thing a change of publisher moves, and an unproven
  answer can only stop an integration and ask, never add or widen one; a forged answer costs the person one question.
- **A question for each integration.** Rejected: they share a bundle, so the answers could not be applied separately.
- **Move the bundle silently when a version asks for nothing more.** Rejected for now: the code under an accepted declaration would
  change without a question, and a declaration that renamed a file would break the integration.

## Reasoning

Everything the person accepted is held next to what was accepted, and every later look is compared with that and nothing the site
controls. A stop is enforced where the registry's rows are read, so no consumer needs its own check and a Background host cannot keep
running behind a router that skips it.

## Consequences

- **The key a DNSLink names is noticed, not proven.** The light client cannot prove a DNS answer, so a change of the key behind a
  DNS name served under `ipns` is a notice and no defence: whoever can alter the answer on its way can also leave it as it was, or show the
  recorded key to this check and another to a load. A different key is handled as a proven change is, with the integration stopped
  until the person accepts, and the question names the key DNS gives and says DNS does not prove it. A lookup that fails or finds no
  DNSLink stops nothing at a look and pauses the site's updates, and stops an integration that is being added as "publisher not recorded". An `https` or `http`
  address, and a DNSLink that names content and no key, records `unobservable`. Such a site is not stopped while its DNSLink names no
  key; the DNSLink starting to name a key is a change, and stops it like any other.
- **One bundle for each site.** The new files are pinned in place of the old, and the old tree stays beside them while a record
  names it; the hosts are stopped first, and every record of the site then switches in one write. A write the disk refuses, or a
  step that stops after the pin, puts the old tree back, so the records still name files that are held and the hosts start. The old
  tree takes disk room until the move completes or is undone.
- **A name whose pointers cannot be proven is not moved unasked.** Files a pointer nobody proved names (a DNSLink, a reader's
  word) are not moved by a look whatever the site's publisher reads as, unless the site is its own content.
- **A name whose pointers cannot be proven is not updated.** A `.eth` name whose contenthash leads through a DNSLink, or whose
  node cannot prove its answers, never has every pointer verified, so its integrations are not moved by an update: the person
  removes them and adds them again, which asks the install's question.
- **A version that asks for nothing more moves only its files, and only where it can.** A look moves them, after the publisher is
  read again and the new files pass their tests, when every integration is declared as accepted; a declaration that differs
  without asking for more (a rename, a narrower list) keeps the accepted snapshot until a version that asks. An Account or a
  Crypto asks. For a site whose publisher cannot be read (an ordinary `https` address) nothing says who served the new files.
- **A changed definition of a standard is blunt.** The grants on its code are taken from every site and integration, and they are
  asked again at the next use.
- **Review is the person's word, not a proof.** A stopped integration comes back when the person accepts what is read at that
  moment, which is only as good as the node that answered.

## Reversibility

- **Cost to reverse:** moderate. The baseline and the stop are fields of a record the person's profile holds; removing them
  returns the integrations to running unconditionally.
- **What would make us revisit:** a proven DNS read, a publisher key in the manifest the loader verifies, or the first site that
  needs to move its integrations without a question.
