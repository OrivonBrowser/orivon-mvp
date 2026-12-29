# ADR-0194: An integration holding the USB grant may use its approved devices in its host and its panel

- **Status:** proposed; amends [ADR-0068](ADR-0068-usb-hid-devices-for-apps.md), which gave USB HID to an app and to a website by origin, by adding the installed Account as a third party to the HID gate
- **Date:** 2026-10-31
- **Type:** security
- **Decided by:** AI recommendation; the owner's private-window answer (2026-10-27) applies: every Account follows its "Allow in private windows" switch, and approvals made in a private window end with the session

## Decision

An Account declares the devices it wants in a `hid` list of filters, the shape ADR-0068 gave an app (`vendorId` required, at most
16). The install question gets a row for it, `Use USB devices that match: Ledger (vendor 2c97)`, in the same red as the other
broad grants, pressed twice like them. The row is a grant of its own: the person can switch it off on the integration's page
and the Account keeps working without devices.

While the row is on, the Account is a party to the HID gate beside an app and a website, and its principal, not its origin, is
what the gate answers for:

- **In its hidden host.** `navigator.hid.getDevices()` lists the devices the person approved for this Account that a declared
  filter matches, and nothing else. The host cannot ask for a device: `requestDevice()` has no gesture and no visible panel there,
  and is cancelled.
- **In its panel.** `navigator.hid.requestDevice()` is served only for the panel the confirmation sheet is showing, placed and
  visible. The chooser is a strip the shell draws in the sheet, above the panel: `<Account> wants to connect to a USB device:
  Nano X` with Connect and Cancel (a list to pick from when more than one device matches). Connect is the approval. The strip
  is guarded like the sheet's Confirm: it answers only a guard's length after it is drawn and a quiet keyboard, opening and
  closing it starts Confirm's guard over, and at most one is open per sheet.
- **Nowhere else.** The Account's session closes over its principal when it is made, so nothing its pages say can name another
  principal or origin. The gate never answers `ask` for an Account: a device that is not approved is simply not listed.

An approval is filed under the principal (`integration:<origin>#<declaration id>`), in a store of its own, and a tab of the
Account's site never reads it. The key of an approved device is the vendor id, the high byte of the product id (the model, as a
Ledger numbers its interfaces) and the serial number, so a device that re-enumerates with another interface keeps its approval.
A device that reports no serial number has no identity of its own to key on, and an approval for it would stand for every device of
that vendor and model: it is neither listed in the strip nor handed to the host, whatever an approval file says. Units that report
one serial number (a Ledger Nano X reports `0001`) are one device to the key, so the person approves a model and a serial number,
not a unit.

The approval ends when the grant does: switching the row off, an update that drops the filters, or removing the Account forgets
its devices, destroys its open panel and ends its host, which closes the connection the host held; the host starts again on
the next call and is given no device. A private window follows the
integration's "Allow in private windows" switch; the private copy keeps its USB row, and what it approves is kept in memory until
the session ends. A private window already open follows the profile in one direction: when the profile removes the Account, switches
it off or takes back its USB row, the copy's USB row ends within seconds and the devices and the connection go with it.

## Context

A hardware wallet's Account needs a device in two places: the hidden host that signs, and the panel that walks the person through
connecting it. ADR-0068 keyed everything by origin, which is the Account's site origin, the same origin a tab of the site has: an
approval made for the host would have been inherited by any page of the site, and a site that offers an Account would have been
handed the person's hardware. The threat model for integrations also requires that the device handlers of an integration's
session close over its principal and never reach the handler a tab uses.

## Alternatives considered

- **File the approval under the origin, as an app's.** Rejected: the site's tabs would inherit what the person approved for the
  Account. The principal is the only identity the host and the panel share that a tab does not.
- **Show Electron's picker, or an Orivon chooser window, for the panel's `requestDevice()`.** Rejected: the panel is a view laid
  over the confirmation sheet, a separate window is drawn over it and can be mistaken for the Account's own page, and the sheet's
  guard (a drawn-and-quiet delay, no press from a stray key) already exists. A strip in the sheet is shell-drawn text the panel
  cannot imitate or cover.
- **Ask for the device in the host, with the question in the sheet.** Rejected: a host has no page the person sees, so a question
  about it could not say what asks, and a device would be requestable by a hidden page with nobody in front of it.
- **Ask about every unapproved device at `getDevices()`, as for an app.** Rejected: an app's question appears in its tab, which
  the person is looking at. An Account's host has none.
- **Keep the product id in the device key.** Rejected for the Account: a device that re-enumerates mid-flow (a Nano X changing
  from the dashboard to an app) would be asked about again at the moment the Account needs it. Provisional, below.

## Reasoning

The same two facts that made ADR-0068 work carry over: the declared filters are a ceiling the web API cannot raise, and the
browser's own gate decides each device. What changes is who is asking. An Account is identified by its principal in every
session that runs it, so keying the approval by principal puts the decision where the host and the panel agree and a tab cannot
reach. Serving `requestDevice()` only to a placed panel keeps the question where a person can see what asks and see the answer.

## Consequences

- `HidParty` gains `{ kind: 'integration', principal, patterns }`. The approvals store takes the kind of subject it keeps, so a
  principal can never be written as an origin or the reverse, and the file is read back with each row's key recomputed.
- The host's session and the panel's session get device handlers that close over the principal; the handlers a tab uses never see
  an integration's session. The listeners for `select-hid-device` and `hid-device-revoked` of a tab skip an integration's session.
- The confirmation sheet's page gains a strip host and the sheet's overlay a second guarded control. A panel can ask for a device
  only while its sheet is the one shown.
- A person who removes an Account, or switches its USB row off, loses its approvals and its open connection at once.

## Reach of a session

An installed Account's host, the panel opened from it and a tab that shows its own page each run in a session of their own, one
for each declaration of an origin (`persist:integration-<hash of origin#declaration id>`). The device handlers of a session
therefore close over one declaration's principal, and two Accounts of the same site hold separate approvals. Nothing here requires
an origin to offer a single Account that holds the USB grant; the check would be needed only if the sessions of an origin were
shared, and this record does not assume they are.

## Device key

The key is *provisional*: vendor id, product id divided by 256, and serial number. It is chosen from what a Ledger device does, whose
product id carries the model in its high byte and the enabled interfaces in its low byte; another vendor that changes its model
byte on re-enumeration would be asked once more, and one that numbers its models in the low byte would share an approval across
models. A measurement of a real Nano X re-enumerating, and of a second vendor's device, settles whether the key stays.

## Reversibility

- **Cost to reverse:** low to moderate. The row is optional on an Account's page, the approvals live in one file that can be
  deleted, and the declaration's `hid` list is additive.
- **What would make us revisit:** the measured re-enumeration of a real device contradicting the key; a vendor whose devices need a
  different byte of the product id; or the owner wanting the Account's question to appear outside the confirmation sheet.
