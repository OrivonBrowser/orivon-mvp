# ADR-0117: An installed app's files are verified before its first answer of a run, not at every start

- **Status:** accepted
- **Date:** 2026-12-01
- **Type:** security
- **Decided by:** owner for the goal (the browser on screen about a second after the click, with apps installed); AI recommendation for the mechanism

## Decision

A start registers each installed app after checking two things and reading no other file: the pin's own leaves produce the pin's
bundle hash, and the manifest on disk is the file the pin names for the manifest. That is enough to hydrate the app's grants and to
register it ([`resolveBundleAtStart`](../../src/loader/serve/serve.ts)). The rest of the pinned tree is hashed once per run, before
the app's first answer: its handler holds every request, a third-party one included, until one verification has said yes
([`verifyOnFirstUse`](../../src/loader/serve/verify.ts)). Once the start has ended, a background task runs the verifications nobody
has asked for, one app at a time.

A tree that fails then is already registered and hydrated, so it keeps a handler that denies every request for the rest of the run
and never falls through to the network. Its update-check record is cleared, and a mark is left beside its pin. The next start sees
the mark and verifies that app in full before registering it, as an install does; an app that still fails is not served, so its
next visit reinstalls it. A passing verification or a reinstall clears the mark. An install or an update verifies in full before it
serves, as before.

## Context

[ADR-0007](ADR-0007-cached-bundles-served-at-their-own-origin.md) requires the cached tree to be re-verified at every load, and
that was built as one whole-tree hash of every installed app, one app after another, on every start, before the first window.
A profile of 35 installed apps (810 MB in 6600 files) spent 6.5 to 7.8 s there on an installed 0.1.1, and a read of the same files
with a warm page cache takes 4.2 s on its own; after a reboot it is a read from a cold disk. The check was never seen on a CI
runner, whose profiles hold no apps.

Most installed apps are not opened in a given run. The check protects an app's first byte, so it is owed before that byte and not
before the window.

## Alternatives considered

- **Hash every app at the start, faster or in parallel.** A read of every file of every app is the cost, and it grows with what is
  installed; parallel reads move it, they do not remove it.
- **Verify each file the first time it is served.** A bundle has one identity ([ADR-0009](ADR-0009-the-bundle-hash-is-an-app-s-content-identity.md)):
  a changed byte anywhere means "this is not the bundle that was pinned". Serving the files that still match would serve part of
  a bundle nobody pinned.
- **Verify only at install and update.** It drops the property ADR-0007 states: a file changed on disk between runs would be served.
- **On a failure at the first answer, unregister the app so it loads as a website, and reinstall it in this run.** The origin is
  already hydrated and registered; its partition carries authority and must never answer from whatever the network serves next
  (`carriesLiveAuthority` in [`serve.ts`](../../src/loader/electron/serve.ts)). Denying for the run and repairing at the next start
  keeps that.
- **Check the pin and the manifest at the start and nothing else, ever.** The manifest alone says nothing about the other files;
  the whole-tree check stays, moved to where it protects what is served.

## Reasoning

What a start needs from an app is its manifest: it hydrates the grants and says what the handler serves. A manifest that is the
leaf its pin names, in a pin whose leaves produce its bundle hash, is a leaf of the hash-pinned bundle, which is what
[A137](../open-questions.md) asks of anything grants are hydrated from. The files are a different question, asked when a file is
about to be sent. Putting the whole-tree check in front of the first answer keeps "verified before any byte is served" true for
every app in every run, and costs the apps a person opens, not the apps installed.

## Consequences

- A start costs one small read per installed app, whatever the apps weigh. The first open of an app whose files the background task
  has not yet reached waits for its whole tree to be hashed: seconds for a bundle of hundreds of megabytes, and the same wait it
  had at every start before.
- An app whose files were damaged is found at its first answer or by the background task, not at the start. Until then it is
  registered, its grants are live and the shell counts it as served from the cache; none of its bytes is sent before it passes.
- A damaged app is denied for the rest of the run and repaired at the next start, where before it was reinstalled by the visit that
  found it. A person who meets "Orivon: the cached bundle failed re-verification against disk" restarts the browser.
- A mark that cannot be written costs only that: the next start registers the app from its manifest again and finds the same
  failure at its first answer.
- A file changed on disk after its app's check has run is not caught until the next run, as before.

## Reversibility

- **Cost to reverse:** cheap: `restorePinnedServing` calls `registerServingFor` for every origin, and the first-answer check, the
  mark and the background task are unused.
- **What would make us revisit:** a bundle that is damaged on disk in practice, so that the denied run costs people more than a
  verification at every start did; or a start with so many large apps that the first open of one regularly waits for its hash.
