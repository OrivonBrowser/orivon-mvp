# ADR-0238: A link scheme has three choices: ask each time, open through Orivon, or do not open through Orivon

- **Status:** accepted; amends [ADR-0161](ADR-0161-link-scheme-handlers-are-integrations.md) on what the rows of a scheme stand for
- **Date:** 2026-11-18
- **Type:** product / architecture
- **Decided by:** owner (each scheme offers exactly three choices; the third sends the link straight to the system's app); AI recommendation for the shape below, *provisional* where marked
- **Builds on:** [ADR-0188](ADR-0188-a-bitcoin-link-opens-the-built-in-payment-sheet.md) (a built-in row may take the links of a scheme)

## Decision

What a scheme's links do is one of three choices, and the registry of integrations holds it as the active row of the scheme's
`link-scheme` key, as it holds the app chosen:

- **Ask each time**: the built-in row of that name is active, or no row is. Every link asks first, as before: each site that
  opens such links, then "Open with your system's app", then "Cancel". The first start gives this to `magnet:`, `nostr:` and `mailto:`.
- **Open through Orivon**: an integration inside Orivon opens the link: an app the person chose, an integration they installed, or
  a built-in row that takes the scheme itself (the payment sheet of `bitcoin:`, which the first start gives). A scheme no
  such row serves has this choice unavailable.
- **Don't open through Orivon**: a second built-in row of every scheme, `builtin:system-<scheme>`, is active, and the link goes
  straight to the system's app without a question. It is never the first built-in of its key, so going back to the built-in lands on
  Ask each time (the payment sheet for `bitcoin:`), never on it.

`mailto:` has these three choices like the others, asking each time to begin with: the gate already asked about it as it does any
scheme no app opens, and the first start now gives it rows so the page can show them.

The snapshot of the Integrations page carries, on the group of each link scheme, the current choice and the rows (by id and key)
that can open the scheme inside Orivon; none means Open through Orivon is unavailable. One request, `setLinkChoice`, sets the
choice: the scheme, the choice, and for Open through Orivon the integration (the first that can open the scheme when none is
named). It moves the same active row the make-default control moves, so a choice made by either is the other's.

**The gate keeps every guard, and asks for one more.** The system choice replaces only the question. The link still has to pass the
grammar of its scheme, the refused schemes, a tab the person is looking at, one question at a time and the length an app is handed
(4096 characters); a longer link is asked about. A built-in that takes the scheme, and a site that serves it for the pages it opens,
come ahead of the system choice, as they do ahead of the question. The hand-off is the one the question's "Open with your system's
app" already makes.

Because no question stands between a page and the system's app any more, the person's own press stands there: the link goes straight
only when the person pressed or typed in the page (the same input the page-opened-window rule reads), and that press is spent by the
link, so one press leads to one link. The press is read when the link arrives, before the gate waits for anything, so one a page's server
made the person give while it held a lookup open is not the link's. A press is one mark for the whole tab, so it speaks only for the tab's
own page: a link a frame of another site sent, and a window opened while another site's frame is on the page, get the question. A window a
page opens carries the press its opener already spent. A link with no press, such as a page's script that sends the tab to the scheme as it
loads, gets the question it always got, so a page never reaches the system's app without the person. A `mailto:` link that names a file to
attach is always asked about, as some mail programs attach it from the link.

## Context

The owner found the options of a link scheme unclear: a person could ask each time or choose an app, and had no way to say that links
should always go to the program of the computer. The question's own "Open with your system's app" answered it one link at a time.

## Alternatives considered

- **A flag beside the registry (a setting for each scheme).** A second place for one decision: the Integrations page's controls move
  the active row and would not know the flag, so the two could disagree. Rejected, as ADR-0161 (link-scheme handlers are integrations) rejected a mirrored file.
- **A mode on the "Ask each time" row.** The row is the way back for an integration that is removed; giving it two meanings makes
  the way back ambiguous, and a person who removed an integration could land on a mode they did not choose.
- **A hidden row, shown by the page only.** The Integrations page of today lists the rows of a group; a row it hides leaves no active row
  to see. The row is listed, named as the choice, and moves like any other.

## Reasoning

The exclusive group already has what a third choice needs: one active row, the old one idle and one click back, and a built-in the
way back leads to. The system's app is a built-in in the same sense the payment sheet is, so it is one more row and one more
reader of the active row, not a second store.

## Consequences

Every link-scheme group has one more row on the page. A scheme set to the system is read from the registry by the gate. The row is off in private
windows until the person lets it in with its "Allow in private windows" switch, so a private window asks each time where the profile
does not: nothing a person chose for the system's app travels into a window meant to leave no trace. A private window changes no row.
An integration that would take a scheme the system opens is asked about first: the system is a holder of the scheme, as a program the
system names is.

The choice is for every site, not one: any page the person pressed or typed in (a key counts, as the page-opened-window rule counts it) can then
send the scheme's links to the computer's program, once for that press. That is the owner's call, and it is why the press is required and spent.
*Provisional*: a per-site choice, as other browsers' "always allow" is, would settle it.

## Reversibility

- **Cost to reverse:** cheap: a row of the registry and one reader in the gate.
- **What would make us revisit:** a scheme whose links must go to the system only in some windows, or to one named program of the system.
