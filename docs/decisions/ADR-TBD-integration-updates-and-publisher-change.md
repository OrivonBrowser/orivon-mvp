# ADR-TBD: A new version that asks for more is asked about once for the site; a new publisher stops its integrations until the person accepts

- **Status:** accepted; the parts marked *provisional* are named below
- **Date:** 2026-10-29
- **Type:** security
- **Decided by:** owner for the rule that a change of the name's owner or of the key behind its content stops the integration until the person accepts, and for one question for a whole site; AI recommendation for the baseline, the stop and the order of an update
- **Builds on:** [ADR-TBD](ADR-TBD-integration-grant-and-per-profile-registry.md) (the record of what the person accepted, one pinned bundle for each offering site), [ADR-0056](ADR-0056-an-installed-app-at-a-name-moves-only-when-the-person-accepts.md) (the site's own update; it moves the site's pin and never the integrations' bundle)

## Decision

Integrations keep their own look at the site that offered them.

- **The look is over the origins integrations were added from.** The standing watch lists every origin that has an installed
  integration, whether or not a tab of it is open, once a minute after the start and then every interval. A site the person routed
  through a tunnel is not looked at, and neither is one that supplies the tunnel the browser needs while the whole browser is on
  a tunnel: nothing is asked of the network for its name.
- **An update is measured against the declaration the person accepted.** Each installed integration holds that declaration in its
  rows. The offered one is compared with it (`integrationWideningFrom`), never with the site's pin, which moves with every version
  the site installs. A version that adds a background run, another way of running, a code, a namespace, scheme, kind, leg or output,
  an address to reach, keys, a device filter, a panel, or another definition of a standard asks again. An integration that is another
  type under the same id asks again under its own name. An id the site added is offered through "Brings its own", never installed by
  an update.
- **The install's refusals run again on the offered declaration.** A version that fails one (a reserved namespace, a bare code a
  third party may not define, an egress-type ban, a cycle, a revoked declaration) is never offered.
- **One question for the site.** "Update <name>?" lists only what is new, under the name of the integration it belongs to, with
  "Keep the old version" and "Update". "Update" moves every installed integration of the site together, because they share one
  bundle; "Keep the old version" changes nothing, and is remembered for that version of that site only: a further move of the
  name asks again, and the site's own update keeps a record of its own, so declining one never silences the other. A panel that is
  closed answers nothing and asks again at the next look.
- **The move is all or nothing, in an order that leaves the least to mend.** The new files are fetched beside the pinned ones and
  every integration is checked on them first; the hosts of the site stop (a host of an integration of another type ends and its
  session is cleared, as a removal does); standards are replaced, and a code whose definition changed loses every grant on it; the
  bundle is pinned; code grants, records and rows follow, the rows last. The press moves the version that was asked about: when
  the name moved while the question was open, it is asked again.
- **A site that offers an integration which runs as a page is not updated yet (provisional).** Such an integration is tested through
  a host over the pinned bundle, and an update pins the new files only after its checks pass, so none can be tested: the update is
  refused whole, says so, and starts no host. It is settled when the old files stay on disk while any record names them, so the new
  files can be pinned and tested before anything moves.
- **The publisher is a baseline, recorded when an integration is added.** For a `.eth` name it is the account that controls the name
  (the owner the NameWrapper holds when the registry names the wrapper, so a sale inside the wrapper is seen) and, when the contenthash
  is an IPNS key, that key, both read through the verifier at the newest block the light client has verified. An `ipfs://`, `ipns://`
  or `bzz://` address is `fixed`; every other address is `unobservable`. Every later look is compared with this record and nothing
  else.
- **A change stops the integration.** Another account or key records "stopped" in the integration's record: its rows read as off,
  so the router, the registry's providers and the launch of Background execution all skip it; its host is stopped and not started
  again; the health card reads "Needs your OK: new publisher" with Review and Remove. A record with no baseline, or one whose read
  could not be proven when the integration was added, is stopped at once as "publisher not recorded". A read that could not be proven
  at a later look changes nothing.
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
- **A question for each integration.** Rejected: they share a bundle, so the answers could not be applied separately.
- **Move the bundle silently when a version asks for nothing more.** Rejected for now: the code under an accepted declaration would
  change without a question, and a declaration that renamed a file would break the integration.

## Reasoning

Everything the person accepted is held next to what was accepted, and every later look is compared with that and nothing the site
controls. A stop is enforced where the registry's rows are read, so no consumer needs its own check and a Background host cannot keep
running behind a router that skips it.

## Consequences

- **A DNSLink to an IPNS key is not observed.** A DNS answer cannot be proven by the light client, so a DNSLink, an `https` or an
  `http` address records `unobservable` and is never stopped for a change of publisher. A DNSLink may carry the key in a later
  build. *Provisional*: it is settled by a proven DNS read.
- **One bundle for each site.** The new files replace the pinned ones when the bundle is pinned (the loader prunes the old tree,
  so it is not kept beside the new one); the hosts are stopped first, the bundle is pinned, and every record of the site then
  switches in one write. A write the disk refuses leaves the records as they were, naming files that are no longer held, so the
  hosts refuse to start and the next look asks about the version again. *Provisional*: it is settled when the loader can keep a
  superseded tree while a record names it.
- **A version that asks for nothing more is not applied.** Its files do not move until a version that asks does, or a new
  integration of the site needs them (then the update is asked first, with no rows). A narrower or renamed declaration keeps the
  accepted snapshot.
- **A changed definition of a standard is blunt.** The grants on its code are taken from every site and integration, and they are
  asked again at the next use.
- **Review is the person's word, not a proof.** A stopped integration comes back when the person accepts what is read at that
  moment, which is only as good as the node that answered.

## Reversibility

- **Cost to reverse:** moderate. The baseline and the stop are fields of a record the person's profile holds; removing them
  returns the integrations to running unconditionally.
- **What would make us revisit:** a proven DNS read, a publisher key in the manifest the loader verifies, or the first site that
  needs to move its integrations without a question.
