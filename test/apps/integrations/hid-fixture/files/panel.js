// The fixture Account's panel: one button that asks for a device, as a hardware wallet's connect step does. What `requestDevice()` settled to
// is kept in `window.__r.req` for a spec to read.
window.__r = { req: null }
const FILTERS = [{ vendorId: 0x1209 }]

window.__panelDevices = async () => {
  try {
    return (await navigator.hid.getDevices()).map((device) => device.productName)
  } catch (error) {
    return `ERR:${error && error.name}`
  }
}

document.getElementById('req').addEventListener('click', async () => {
  window.__r.req = 'pending'
  try {
    const devices = await navigator.hid.requestDevice({ filters: FILTERS })
    window.__r.req = `devices:${devices.map((device) => device.productName).join(',')}`
  } catch (error) {
    window.__r.req = `ERR:${error && error.name}`
  }
  document.getElementById('status').textContent = window.__r.req
})
