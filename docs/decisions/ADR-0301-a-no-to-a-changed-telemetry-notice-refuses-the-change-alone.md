# ADR-0301: Orivon Search's statistics follow the telemetry choice, and a No to a changed notice refuses the change alone

- **Status:** accepted
- **Date:** 2026-12-30
- **Type:** product / privacy
- **Decided by:** owner (that the search site's statistics are on for a person who accepted telemetry, words included; that people are told and asked first; that a No
  refuses the update and leaves the earlier choice counting); AI recommendation (the mechanism)
- **Builds on:** [ADR-0063](ADR-0063-telemetry-v2.md) (the notice version), [ADR-0300](ADR-0300-the-default-profile-gives-named-sites-named-permissions.md) (Orivon Search may read `clientId`)

## Decision

Notice version 7 says that Orivon Search turns its own statistics on for a person who accepted telemetry, and what they hold, the words searched included. The welcome window
says it in its first paragraph. The site learns of the acceptance from `orivon.app.clientId()`, which answers a site the default profile gives `install.id` to only under an
acceptance of notice 7 or later (`SITES_NOTICE_VERSION`).

An acceptance of notice 6 covers every report sent today, so it goes on counting (`REPORTS_NOTICE_VERSION`), before the new question is answered and after a No to it. That No is
kept beside the acceptance (`refusedNotice`), and the question comes back only with a newer notice. The window says so where it applies. Settings turns off everything. An acceptance older than notice 6 does not cover
the reports: it stays void until it is answered, and a No there is one to everything.

## Context

The welcome window promised that telemetry never sends a person's searches, and the search site's statistics hold them. Under one notice version for everything, a No to an addition also ended the
reports the person had agreed to.

## Alternatives considered

- **Turn the site's statistics on under the acceptances already given.** Those were given to a window that said searches are never sent.
- **Leave the words out when the yes came from the browser.** Offered to the owner, who chose to send them and say so.
- **Treat a No as a withdrawal.** A person who refuses an addition has not taken back what they agreed to, and Settings is where that is done.
- **A second switch in Settings for the site's part.** The site has its own, and its answer counts before the browser's.

## Consequences

- Everyone who accepted is asked once at the next start. Nobody's reports stop for it, except for acceptances older than notice 6, which were void already.
- A change to a report has to raise `REPORTS_NOTICE_VERSION` too, or people are measured past what they agreed to.
- The search's statistics carry a random number and not the install ID, so **Delete my data** does not reach them; the notice says so.
- An earlier Orivon that shares the consent file reads an acceptance of notice 7 as undecided and sends nothing, as it does for any newer notice.

## Reversibility

- **Cost to reverse:** cheap in code; saying less is a narrowing and asks nobody again.
- **What would make us revisit:** counsel finding that the two need two answers, or many people refusing telemetry for the search's part.
