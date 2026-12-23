# ADR-0133: A site with Orivon permissions keeps every ordinary web function a website has

- **Status:** accepted. Amends [`ADR-0028`](ADR-0028-a-site-shows-notifications-only-after-the-person-allows-it.md), [`ADR-0049`](ADR-0049-a-website-is-asked-once-per-site-for-each-powerful-permission.md), [`ADR-0055`](ADR-0055-a-page-shares-a-screen-only-through-orivon-s-picker-and-only-by-a-call-orivon-makes.md) and [`ADR-0068`](ADR-0068-usb-hid-devices-for-apps.md) where they say an app is refused, exempt or never asked
- **Date:** 2026-12-23
- **Type:** security
- **Decided by:** owner; the per-kind rules below are an AI recommendation accepted by default

## Decision

A permission of Orivon's never takes an ordinary web function away from a site; it may leave a site more
than a website has. An app (a site with an `orivon.json`) is asked, remembered and listed as a website is for
every kind of `src/main/site-settings/kinds.ts`, in the same site popup and Settings. A kind its manifest declares
(camera, microphone, screen sharing, USB and HID devices) is decided by the grant: the ordinary question is never
asked for it, and a kind the person took back is not offered to be allowed again. What an app that holds grants has
beyond a website stays: WebGPU with no question, pop-ups with no click, and repeat downloads. Only the person's own
block stops any of these: the site set to "Block", or the default for all sites where that default is a block
("Ask" and "only after a click" are not). The block wins over the grant too.

Until an app has registered in a run, one on record has each declarable kind answered "no", with nothing stored,
rather than asked as a website's: the disk keeps its grants, not its manifest.

## Context

The per-site surfaces tested "is this an app?" and then refused the request (camera, location,
clipboard, MIDI and the rest, notifications, an undeclared screen share or device), and passed over the
person's blocks (JavaScript, images, sound, automatic downloads, pop-ups). A site that added a manifest to
gain `orivon.*` lost web functions it had before, and a person who blocked one for a site was not obeyed there.

## Alternatives considered

**Add a manifest kind for each web permission.** An ordinary website needs no manifest to ask,
so an app would have to declare what a website gets without declaring.

**Ask an app only for notifications.** The same loss stays for every other kind.

**Keep apps exempt from the person's blocks.** A person who blocks JavaScript or sound for a site means the
site, whatever it declares.

**Put apps under every website default.** It takes from an app a pop-up, a download or WebGPU it had without
anyone having asked for that.

## Reasoning

A manifest is how an app asks for powers beyond the web. It is no reason to hold less than the
web. The per-site question and its stored answer are already the person's own decision, so they
bound an app as well as a website.

## Consequences

- An app may now ask for a location, a clipboard read, MIDI, idle detection, window management,
  WebGPU and notifications, and for a camera, microphone, screen or HID device it did not declare.
- The person's image and sound blocks apply to apps, and their own block for an app's pop-ups, downloads or WebGPU
  does too. A JavaScript block does not reach an app served from its pinned files, which has no row for it.
- An app whose site dropped its manifest stays on record until the person removes it, and is answered "no" for
  the declarable kinds until then.
- A page that was a website keeps the answers the person gave its origin when it becomes an app,
  except an allow for a declared kind, which the grant now decides.
- Clearing an app's data forgets the answers given to it.

## Reversibility

- **Cost to reverse:** moderate. Apps will rely on asking.
- **What would make us revisit:** an app using a per-site question to get round what its grants
  were meant to bound.
