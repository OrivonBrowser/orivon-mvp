// The panel of the QR Wallet. The browser draws it in the signing sheet, where it is given the request (`orivonPanel.context()` is an
// object), and as the Account's setup, where it is given none (null). In a signature it shows nothing until the host asks, which is
// after the person confirms; then the two steps. It never signs and never confirms: it shows the code, reads the answer and hands the
// parts to the host.

import { CHANNEL, createPanelLink } from './bridge.js'
import { createSigningFlow } from './panel-model.js'
import { mountSigning } from './panel-view.js'
import { runSetup } from './panel-setup.js'
import { createScanner } from './scanner.js'
import { browserRoom } from './room.js'

const OUTSIDE = 'This page is shown inside Orivon, in the confirmation sheet and in the Account\'s setup.'

/** The operation the browser says this panel is for: an object, null for the setup, or undefined when this is no panel of Orivon's. */
async function operation () {
  try {
    return await window.orivonPanel?.context()
  } catch {
    return undefined
  }
}

/** The height the signing steps ask the browser for, which narrows it to the sheet's room: the panel draws to fit what it is given, so the browser must not size it from the drawing. */
const SIGNING_HEIGHT = 600

function startSigning (root) {
  void window.orivonPanel?.setHeight?.(SIGNING_HEIGHT)?.catch(() => {})
  /** @type {ReturnType<typeof createSigningFlow>} */
  let flow
  const link = createPanelLink({ channel: new BroadcastChannel(CHANNEL), onRequest: (message) => { flow.request(message) }, onEnded: (message) => { flow.ended(message) } })
  flow = createSigningFlow({ link })
  const scanner = createScanner({ onText: (text) => { flow.scanned(text) }, onStatus: (status, problem) => { flow.cameraChanged(status, problem) } })
  mountSigning({ root, flow, scanner, room: browserRoom() })
  globalThis.qrPanelState = flow.state
  const close = () => {
    scanner.stop()
    flow.close()
  }
  window.orivonPanel?.onClose(close)
  window.addEventListener('pagehide', close)
  link.hello()
}

function startSetup (root) {
  const link = createPanelLink({ channel: new BroadcastChannel(CHANNEL), onRequest: () => {}, onEnded: () => {} })
  const { flow, scanner } = runSetup(root, { note: link.note })
  globalThis.qrSetupState = flow.state
  window.orivonPanel?.onClose(() => { scanner.stop() })
  window.addEventListener('pagehide', () => { scanner.stop() })
}

async function start () {
  const context = await operation()
  const signing = document.getElementById('signing')
  const setup = document.getElementById('setup')
  const outside = document.getElementById('outside')
  if (context === undefined) {
    outside.textContent = OUTSIDE
    outside.hidden = false
    return
  }
  if (context === null) {
    setup.hidden = false
    startSetup(setup)
  } else {
    signing.hidden = false
    startSigning(signing)
  }
}

void start()
