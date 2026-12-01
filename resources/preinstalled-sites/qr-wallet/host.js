// The hidden host of the QR Wallet: ACCOUNT_0_1 for the devices paired in this page's storage, which the panel shares. Identity is
// answered from storage with no device. A signature goes to the device through the bridge: the host shows the panel the code, and the
// panel (drawn in the browser's sheet, after the person confirms) shows it to the device, reads the answer back with the camera and
// gives the host its parts, which the handlers check against the key asked for before the browser is given anything.
import { createQrAccount } from './account/account.js'
import { createBip137Handler } from './account/btc-bip137.js'
import { createBip322Handler } from './account/btc-bip322.js'
import { createBitcoinHandler } from './account/btc-sign.js'
import { createEthBatcher } from './account/eth-batch.js'
import { createEthHandler } from './account/eth-sign.js'
import { createOperate } from './account/operate.js'
import { accountStore } from './account/store.js'
import { CHANNEL, createHostBridge } from './bridge.js'

/**
 * What a problem report can read: a refusal's rule or a panel's trouble, in a word and a few of its details. Nothing secret is ever
 * passed here. The browser relays a host's warnings to its own log, which is where a report finds them.
 * @param {(line: string) => void} log
 */
export const noteTo = (log) => (reason, detail) => { log(`[qr-wallet] ${reason}${detail === '' ? '' : `: ${detail}`}`) }

/**
 * @param {{ storage: { getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }, channel: { postMessage: (message: unknown) => void, onmessage: unknown, close?: () => void }, note?: (reason: string, detail: string) => void }} deps
 */
export function createHost ({ storage, channel, note = noteTo((line) => { console.warn(line) }) }) {
  const bridge = createHostBridge({ channel, note })
  const operate = createOperate({
    device: bridge.device,
    handlers: [
      createEthHandler({ note }),
      createBitcoinHandler({ note }),
      createBip322Handler({ note }),
      createBip137Handler({ note })
    ],
    batchers: [createEthBatcher({ note })]
  })
  const { protocol } = createQrAccount({ store: accountStore(storage), operate })
  return { protocol, bridge }
}

/**
 * Gives the browser the Account, every function of `ACCOUNT_0_1` (the call of several requests among them: a browser that can install
 * this Account, which needs the camera grant, has it). A refusal is an error: it is told to the problem report, with the browser's words,
 * and thrown, so that the page has no Account and says so by failing.
 * @param {{ provide: (code: string, protocol: object) => void }} integration
 * @param {object} protocol
 * @param {(reason: string, detail: string) => void} note
 */
export function provideAccount (integration, protocol, note) {
  try {
    integration.provide('ACCOUNT_0_1', protocol)
  } catch (error) {
    note('provide-refused', String(error?.message ?? error).slice(0, 120))
    throw error
  }
}

function start () {
  const note = noteTo((line) => { console.warn(line) })
  const { protocol, bridge } = createHost({ storage: localStorage, channel: new BroadcastChannel(CHANNEL), note })
  globalThis.qrWalletState = bridge.state
  addEventListener('pagehide', () => { bridge.close() })
  provideAccount(globalThis.orivonIntegration, protocol, note)
}

if (typeof globalThis.orivonIntegration === 'object' && globalThis.orivonIntegration !== null) start()
