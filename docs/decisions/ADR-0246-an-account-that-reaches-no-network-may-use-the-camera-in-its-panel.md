# ADR-0246: An Account that reaches no network may use the camera in its panel

- **Status:** proposed; narrows the rule that an Account's panel can use nothing but its declared USB devices, and models the grant on [the USB grant](ADR-0194-an-integration-holding-the-hid-grant-may-use-its-approved-devices-in-its-host-and-panel.md)
- **Date:** 2026-11-24
- **Type:** security
- **Decided by:** owner: the only limit of the Account type is being offline, so a camera is allowed to an offline Account

## Decision

An Account declares the camera with `camera: true` beside its `descriptors` and its `hid`. The value is `true` or the member is left out;
presence is the ask, as for an app's `capabilities.media`.

An Account that declares it is held to one rule at install, read from the whole declaration: every key is held `here` or on a
`device`, and it names no `uses`. It reaches no network and runs no code of another standard, so what the camera shows the
Account's panel has no way out of the browser. An Account whose keys are held `elsewhere`, or that uses a code, is refused with
`An Account that uses the camera keeps its keys on this computer or on a device and reaches no network.` The camera and the USB grant
may be declared together; the USB rule (every key on the device) still holds when `hid` is listed.

The install question gets one more row, `Use the camera in its panel`, with the detail `Only the panel you see in a signing sheet
or in the Account's setup can use it. This Account reaches no network.` It is a grant of its own beside the Account's: optional,
on by default, switchable, and shown with the camera's mark. Its risk is the one an app's `media.camera` row has, taken from the same
table, so the two cannot disagree. The person can switch it off on the Account's page, under "What it may do", and keep the Account.

- **An update** that starts declaring the camera widens the Account and asks again (`It now asks for the camera`). One that stops
  declaring it drops the row and asks nothing.
- **A private window's copy** keeps the row only while the profile's row is on: when the profile switches the row off, removes the
  Account, switches it off or stops allowing it in private windows, the copy's camera ends within seconds. Nothing is given back.
- **The record** is the integration's own: the grant is held while the Account's declaration has the camera, a row of it is on, the
  record is not waiting for the person to accept its publisher, and the camera item is on. It is not a broker grant: no `media.camera`
  entry is written for the Account's principal, and an app's camera grant is never read for it.

What the grant opens at run time is decided here and built with the panel's session:

- **Video only.** A request for audio, for both, for a screen or for anything else is refused whole. There is no microphone and no
  screen for an Account.
- **Only the top frame of a panel the confirmation sheet has placed and shows**, whether the panel is in a signing sheet or in the
  Account's setup. The hidden host, a frame inside a panel, a panel the sheet has hidden or closed and a tab of the Account's site are
  refused.
- **No question per use.** The row is the consent, as a held grant is for an app's camera, and the panel can start the camera when
  its page asks. While a panel holds the camera, the browser's own label in the sheet says so.
- **It ends with the grant.** Switching the row off, an update that drops the camera, or removing the Account closes the open panel
  and ends the host, as the USB row does, and the camera is released with the panel.

## Context

An Account whose device never touches a cable or a network shows and reads QR codes: the person holds the device's screen up to the
computer's camera and the computer's screen up to the device. An Account's panel could use nothing but its declared USB devices, so
it could not read a code. What defines the type is that it is offline: it has no network of its own and no code of another standard.
A camera adds no way out for what it reads, so that limit is kept and the camera is allowed inside it.

## Alternatives considered

- **Ask the person at each use, as a site is asked for its camera.** Rejected: the panel is placed in a sheet the person has just
  opened to sign or to set the Account up, and a question drawn over it would be one more press at the moment the guard of the sheet
  is meant to keep presses deliberate. The row at install is the question, and the label says when the camera is on.
- **Let an Account that reaches one transport use the camera.** Rejected: such an Account has a network, and what the camera shows
  could be carried through it. The rule would have to inspect what the Account sends, which the browser cannot do.
- **A broker grant of `media.camera` for the Account's principal.** Rejected: a broker grant belongs to an app's page and is read by
  the permission gate for a tab. The Account's panel is not a tab, and a grant that a tab's gate could read for the Account's origin
  would lend the camera to the site.
- **A higher risk than an app's camera.** Rejected: the camera is the same device whoever asks, and the extra safeguards (no
  network, the placed panel alone) belong to the rule, not to the colour of a row.

## Reasoning

The USB grant showed the shape: a declaration the loader reads as plain data, a row at install that is a grant of its own, a record
the host reads on each decision and never keeps, and an end that follows the grant. The camera copies it step by step, so the
install, the update, the Account's page and the private window behave as the person has seen them behave for USB devices. What
is new is the rule that makes the grant safe: an Account a camera can show a secret to must have no way to tell anyone else.

## Consequences

- `AccountIntegration` gains `camera?: true`, which changes `src/contracts/integrations.ts`: the contracts surface and a
  `### Changed for apps` line at release.
- The install and update plans, the question, the Account's page and a private window's copy know a grant whose id is `camera`.
- A site that offers an Account which declares the camera is asked about one more row. A site whose Account stops declaring it
  loses the row without a question.

## Reversibility

- **Cost to reverse:** low. The member is optional and the grant is one row of the integration's own record; removing the member
  makes the loader skip an Account that declares it.
- **What would make us revisit:** an Account that needs the camera and a network together, which would need a way for the browser to
  see what leaves; or a measured case where the label in the sheet is not enough to tell the person the camera is on.
