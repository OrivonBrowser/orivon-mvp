// The panel opened with no request: the Account's setup. It pairs devices and lists them in the storage the host reads (the panel runs
// in the host's own session), reading each device's connection code with the camera.

import { createScanner } from './scanner.js'
import { createSetupFlow } from './setup-model.js'
import { mountSetup } from './setup-view.js'

/**
 * @param {HTMLElement} root the page's setup element
 * @param {{ storage?: Storage, note?: (reason: string, detail: string) => void, scanner?: Partial<Parameters<typeof createScanner>[0]> }} [options]
 */
export function runSetup (root, { storage = localStorage, note, scanner: scannerOptions = {} } = {}) {
  /** @type {ReturnType<typeof createSetupFlow>} */
  let flow
  const scanner = createScanner({ onText: (text) => { flow.scanned(text) }, onStatus: (status, problem) => { flow.cameraChanged(status, problem) }, ...scannerOptions })
  flow = createSetupFlow({ storage, ...(note === undefined ? {} : { note }) })
  mountSetup({ root, flow, scanner })
  return { flow, scanner }
}
