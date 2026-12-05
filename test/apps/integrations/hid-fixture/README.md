# `test/apps/integrations/hid-fixture/`: an Account that asks for USB devices and has a panel

**What lives here.** `files/` is the bundle of a site that offers one Account, `Fixture USB Key`, whose declaration lists the devices it
asks for (`capabilities.devices.hid: [{ vendorId: 0x1209 }]`, the generic test vendor) and names a panel page. The hidden host (`host.js`) exposes what the Account
would do with `navigator.hid` as functions a spec calls from main: `hostDevices` (what `getDevices()` lists), `hostOpen`, `hostSend` (a report to
the open device), `hostClose`, `hostRequest` (a `requestDevice()` with no gesture and no panel) and `hostState` (the `connect` and `disconnect` events it
heard). The panel (`panel.html`, `panel.js`) has one button that calls `requestDevice()`, and keeps what it settled to in `window.__r.req`.
`site.mjs` returns the files as a map and as the files of a site that offers the Account, with the options a spec varies (the filters, or none).

**What it depends on.** Nothing at runtime beyond the pages' own files. A spec that plugs a device in needs the virtual HID device of
[`test/support/virtual-hid/`](../../../support/virtual-hid/README.md).

**What it must never import.** Anything under `src/`.
