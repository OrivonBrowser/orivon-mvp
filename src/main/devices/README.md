# `src/main/devices/`: WebHID for an app and for a website

**What lives here.** The runtime of `devices.hid`
([ADR-0068](../../../docs/decisions/ADR-0068-usb-hid-devices-for-apps.md)): an app uses `navigator.hid` in its own page,
Chromium does the device I/O, and these files are the gates in front of it.

| File | Job |
|---|---|
| `hid-policy.ts` | Pure: the device key an approval is stored under, filter matching, and the one decision `allow`, `ask` or `deny` |
| `hid-gate.ts` | Pure over its dependencies: the permission check, the device permission handler's answer, what the chooser lists, and "Not now" for the session |
| `hid-approvals.ts` | The devices the person approved, per origin, in `hid-devices.json` under the profile; loopback and plain-http origins stay in memory |
| `hid-asker.ts` | Pure over its dependencies: "Connect this device to this app?", one open question per origin and device |
| `hid-select.ts`, `hid-chooser.ts` | `navigator.hid.requestDevice()`: Orivon's chooser in place of Electron's pick of the first device, and the pick as the approval |
| `hid-site-asker.ts` | The `hid` permission check, joined to the per-site asker registry |
| `hid-grant-watch.ts` | Revoking the app's grant forgets its devices; an Account losing its USB grant (revoked, no filters left, removed) forgets the devices filed under its principal; nothing is said of the grant of a principal the broker has not registered |
| `hid-integration.ts` | `createIntegrationHid`: what an installed Account's session is answered, by its principal: the permission and device checks from the gate, `requestDevice()` through the strip the confirmation sheet draws (the pick is the approval), `forget()`, and the names of the approved devices for the integration's page. Pure; no `electron` |
| `hid-rows.ts` | The approved devices as Settings shows them, under an app's card and under a site |
| `install-choosers.ts` | The installer that wires all of the above to the sessions and the tabs |

**What it depends on.** `electron` (the installer only), [`../shell/`](../shell/) (`ShellInstaller`, `ShellServices`, `askQuestion`), [`../integrations/hid-grant.ts`](../integrations/hid-grant.ts) (the filters an installed Account may be offered now, read at every decision) and [`../sessions/integration-hid.ts`](../sessions/integration-hid.ts) (the slot the Account's session asks, and the strip's types),
[`../auth/`](../auth/) (`askChooser`), [`../sessions/`](../sessions/) (`site-asks.ts`, `device-permission-handler.ts`),
[`../site-settings/`](../site-settings/) (`app-origin.ts`), [`../../broker/policy/`](../../broker/policy/) (the filter grammar).

**What it must never import.** [`../shell/tabs.ts`](../shell/tabs.ts) or [`../shell/tab-view.ts`](../shell/tab-view.ts).

**Owner stream.** `shell`.

**Electron dependence.** The installer and the handlers it registers are tied to Electron; every other file here imports no `electron` at runtime and is unit tested with fakes.

## Design notes

**The device permission handler is consulted for every HID device on the machine, not only the ones an app asks about.**
Chromium calls it for each device whenever a page lists devices or a device connects, so `hid-gate.ts` answers from the
grant's filters first and starts a question only for a device a filter matches. A device outside the grant is never
asked about, and a website is never asked at all: only the chooser asks a website.

**A chooser pick counts only if the handler says yes for that device**, so `hid-select.ts` records the approval before it
tells Chromium which device was picked.

**The page is told a device appeared with an event built in its own world** (`../../preload/hid-announce.ts`): Electron 44
builds a `HIDConnectionEvent` whose `device` is null, so the event gets an own `device` property, taken from the page's
`getDevices()`.

**An approval is dropped when the grant is.** The broker reports only that an origin's grants changed, so
`hid-grant-watch.ts` asks, on each change, whether an app that has approved devices still holds `devices.hid` live or on
disk; the disk side covers an app not opened this session.

**The `hid` check arrives with no page attached.** Before a chooser can open Electron asks "may this origin request a
device" with a null web contents (measured), so `hid-site-asker.ts` answers that from the origin alone. The frame is
then checked where it is known: `hid-select.ts` serves only a tab's top frame.

**Sessions that are not tabs answer no for every device themselves.** Electron's device handler gets an origin and a device
and no page, and the gate installs the same handler on every session, so the web-context session, the child-host session and
each embed partition each set `setDevicePermissionHandler(() => false)` next to their deny-all permission handlers. Without
it a document there, at an origin a tab was given a device for, would be handed that device by `getDevices()`.

**An installed Account is a third party to the gate, by its principal.** `hid-gate.ts` answers for `{ kind: 'integration', principal, patterns }` as it does for an app, with three differences: the
decision is never `ask`, so an unapproved device is simply not listed, and neither is a device with no serial number (it has no identity to approve); the approvals are filed under the principal in
`hid-integration-devices.json` and keyed by vendor, model (the product id's high byte) and serial number, so a device that re-enumerates
with another interface keeps its approval; and `requestDevice()` is answered only through the strip in the confirmation sheet, served by
[`../integration-host/hid-panel-route.ts`](../integration-host/hid-panel-route.ts) for a panel that is placed and visible. The session's
handlers close over the principal when the session is made, so nothing a page says names another, and `install-choosers.ts`'s listeners for
`select-hid-device` and `hid-device-revoked` skip an integration's session: a tab's approval is never forgotten by an Account's `forget()`,
nor the reverse. A private session keeps the approvals in memory.
