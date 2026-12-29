# ADR-0293: A site has no largest size

- **Status:** accepted
- **Date:** 2026-12-27
- **Type:** product / architecture
- **Decided by:** owner (no limit on a site's size); the bounds that stand in its place are AI recommendations, provisional

## Decision
Orivon keeps a site of any size. Once the person has said yes to it, a download is stopped by the disk and by nothing else: it may take what is free, less 1 GiB
left for the rest of the computer, or half of what is free on a disk with less than 2 GiB. Before they have answered, a site may take 512 MiB.

## Context
A bundle could hold 512 MiB at most. A desktop program carried by a site passes that easily (a game's data alone is 600 MB and more), and how large an app is
is its developer's business: the person feels it as a longer first load, which is the developer's to weigh.

The download of an app starts when its page has loaded, beside the question and before it is answered
([ADR-0076](ADR-0076-a-first-visit-loads-as-a-website-while-the-app-is-asked-about-and-cached.md) and [ADR-0075](ADR-0075-a-published-app-is-let-in-when-allowed-and-each-file-is-checked-as-it-is-served.md)), so a limit is not only about apps the person wants.

## Alternatives considered
- **A higher number.** It moves the same refusal to a larger app and still says nothing true about the computer it runs on.
- **No bound at all, before the answer too.** A page that is only opened could fill the disk while its question is on the screen.
- **No download before the answer.** It would make every app the person allows slower to open the next time, to bound a case the 512 MiB already bound.
- **The limits of one file (64 MiB) and of the number of files (4,096) gone too.** Kept: a file is held whole in memory to be checked before a page is given
  any of it, and every file is hashed again at each start. Neither bounds the size of a site by itself for a build that packs its small files.

## Reasoning
The disk is the real limit, it is different on every computer, and it can be asked. The answer is the moment a person takes a site in, so what may happen before
it is what a page may do to anyone.

## Consequences
- `MAX_BUNDLE_BYTES` is gone, from the bundle format too: a bundle's identity never depended on its size. A build tool or another implementation that still refuses
  one over 512 MiB is stricter than Orivon.
- An Orivon from before this keeps refusing such a bundle: there the site runs from the network and is never kept.
- A download may last for hours: past 30 minutes it goes on while it has come in at 64 KiB a second or faster.
- Updates of a site the person keeps are downloaded under the same rule, so an allowed site can take much of a disk. Deleting a site in Settings removes the files kept of it.

## Reversibility
- **Cost to reverse:** moderate: sites larger than a new limit would stop being kept.
- **What would make us revisit:** a report of a disk filled by a site the person did not want, or of a download that never ended.
