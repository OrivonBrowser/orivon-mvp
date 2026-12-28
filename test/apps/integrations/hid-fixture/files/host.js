// The hidden host of the fixture Account. A spec calls these functions from main, as the Account's own code would call `navigator.hid`.
const FILTERS = [{ vendorId: 0x1209 }]
const state = { device: null, events: [] }
const describeDevice = (device) => ({ vendorId: device.vendorId, productId: device.productId, productName: device.productName })

window.hostState = () => ({ open: state.device !== null, events: state.events })

for (const type of ['connect', 'disconnect']) {
  if ('hid' in navigator) navigator.hid.addEventListener(type, (event) => { state.events.push({ type, device: describeDevice(event.device) }) })
}

/** What `getDevices()` lists to the host now, or the name of the error it threw. */
window.hostDevices = async () => {
  try {
    return (await navigator.hid.getDevices()).map(describeDevice)
  } catch (error) {
    return `ERR:${error && error.name}`
  }
}

/** Opens the first device the host is given and keeps it open. */
window.hostOpen = async () => {
  try {
    const [device] = await navigator.hid.getDevices()
    if (!device) return 'no device'
    await device.open()
    state.device = device
    return 'open'
  } catch (error) {
    return `ERR:${error && error.name}`
  }
}

/** Writes a report to the device the host holds open: 'sent', or the name of the error. */
window.hostSend = async () => {
  if (state.device === null) return 'no open device'
  try {
    await state.device.sendReport(0, Uint8Array.from({ length: 64 }, (_, index) => index + 1))
    return 'sent'
  } catch (error) {
    return `ERR:${error && error.name}`
  }
}

/** Closes the device the host holds open. */
window.hostClose = async () => {
  if (state.device === null) return 'none'
  try {
    await state.device.close()
    state.device = null
    return 'closed'
  } catch (error) {
    return `ERR:${error && error.name}`
  }
}

/** The host asks for a device itself. It has no user gesture and no panel, so it must be refused. */
window.hostRequest = async () => {
  try {
    const devices = await navigator.hid.requestDevice({ filters: FILTERS })
    return `devices:${devices.length}`
  } catch (error) {
    return `ERR:${error && error.name}`
  }
}
