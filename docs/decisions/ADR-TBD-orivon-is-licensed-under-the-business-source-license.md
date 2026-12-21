# ADR-TBD: Orivon is licensed under the Business Source License 1.1, and each version becomes AGPL-3.0-only a year after its release

- **Status:** accepted
- **Date:** 2026-11-17
- **Type:** product
- **Decided by:** owner (the licence, a change to AGPL-3.0-only one year after each release, and a grant that bars only
  commercial products that compete); AI recommendation for the grant's wording

## Decision

Orivon's own code is licensed under the Business Source License 1.1 (`BUSL-1.1`), with these parameters
([`LICENSE`](../../LICENSE)):

- **Licensor:** Davide Martinico.
- **Additional Use Grant:** any production use except a Competing Use: making Orivon, or a work derived from it,
  available to others in a commercial product or service that substitutes for Orivon, substitutes for another product
  or service the Licensor offers using it, or offers the same or substantially similar functionality.
- **Change Date:** for each version, the first anniversary of its first public distribution.
- **Change License:** AGPL-3.0-only.

Code under `vendor/`, and any file or folder that names a licence of its own, keeps that licence. A version first
released under AGPL-3.0-only keeps that licence. A contribution comes in under a licence to the Licensor broad enough
for BSL, for AGPL-3.0-only and for other terms ([`CONTRIBUTING.md`](../../CONTRIBUTING.md) section Licence of your
contribution).

## Context

Under AGPL-3.0-only, anyone may sell Orivon's newest work in a competing product the day it is published, provided they
publish their changes. The aim is that a commercial competitor cannot profit from new work while it is new, while every
other use stays open and the code still ends up under a copyleft licence. Every commit on public `main` has one author,
so this repository's code can be relicensed. A licence once granted cannot be withdrawn, so what was published under
AGPL-3.0-only stays available under it.

## Alternatives considered

- **AGPL-3.0-only, unchanged:** lets a commercial competitor ship the newest work at once.
- **Functional Source License 1.1:** the same Competing Use rule, ready-made, but each version converts after a fixed two
  years and to Apache-2.0 or MIT, which would let a competitor close a copy then. Changing either term makes it a custom
  licence.
- **PolyForm Shield 1.0.0:** bars competing use, but never converts to an open-source licence.
- **BSL with no grant ("None"):** bars all production use, so nobody could use Orivon as their browser.
- **BSL barring free competing forks too:** bars more than the aim; a non-commercial fork does not profit from the work.

## Reasoning

BSL is the licence whose own terms carry a dated change to a GPL-compatible licence, and its Additional Use Grant is
where the uses allowed before that date are written. The grant takes the Functional Source License's three-part
definition of a Competing Use, which was written for this aim. AGPL-3.0-only as the Change License keeps the network
clause, and meets BSL's covenant that the Change License be compatible with GPL version 2.0 or later (GPLv3 section 13).

## Consequences

- Each version is source-available, not open source by the OSI definition, until its Change Date. `package.json`, the
  AppStream file and the AUR package say `BUSL-1.1`.
- Every package carries `LICENSE` as `resources/LICENSE.orivon.txt`, because the licence's Terms ask every copy to display
  it; the AUR package links it into `/usr/share/licenses/orivon-bin/`.
- `vendor/electron-chrome-extensions` is GPL-3.0, which cannot be combined into a program distributed under BSL. Its
  other licence, the Patron License, holds only while the Licensor sponsors its author. A build that includes it cannot
  be released under BSL until one of three is done: take the Patron License, replace the library, or ship Chrome
  extension support apart from the BSL program.
- A pull request is merged only under the inbound licence in `CONTRIBUTING.md`.
- The ported apps live in their own repository under their own licensing ([ADR-0020](ADR-0020-ported-apps-live-in-a-separate-repository.md)).
- Provisional: the Additional Use Grant and the contribution clause have not been read by a lawyer. A lawyer's read
  settles both.

## Reversibility

- **Cost to reverse:** cheap toward more freedom: the Licensor can grant AGPL-3.0-only, or any wider licence, for any
  version at any time. Narrowing a version already released under BSL is not possible.
- **What would make us revisit:** a lawyer's read of the grant or the contribution clause; a contributor who will not
  contribute under those terms; the GPL-3.0 library still in the build when the first BSL version is due.
