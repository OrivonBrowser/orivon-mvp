// What the specs of `window.webln` share on the page's side: a button whose real click calls `sendPayment` from a script the page loaded
// itself, what the page recorded of each call, and one-off calls of the standard's other methods.
import type { Page } from 'playwright'
import { expect } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

export const NO_CLICK_WORDS = 'A payment needs a click or key press in the page.'
export const DENIED_WORDS = 'The payment was not made.'
export const UNREACHABLE_WORDS = 'The payment did not complete.'

export interface WeblnSeen {
  readonly result?: { readonly preimage?: string }
  readonly error?: string
}

/** Puts a button on the page whose click calls `window.webln.sendPayment(invoice)` and records how the call came out; each arming starts the record afresh. */
export async function armWebln (site: AppServer, view: Page, invoice: string): Promise<void> {
  await pageCall(site, view, (asked: string) => {
    const w = window as unknown as { webln: { sendPayment: (invoice: string) => Promise<{ preimage?: string }> }, __weblns: unknown[] }
    w.__weblns = []
    document.getElementById('webln')?.remove()
    const button = document.createElement('button')
    button.id = 'webln'
    button.textContent = 'Pay with WebLN'
    button.style.cssText = 'position:fixed;left:20px;top:20px;width:200px;height:60px'
    document.body.appendChild(button)
    button.addEventListener('click', () => {
      const record: Record<string, unknown> = {}
      w.__weblns.push(record)
      w.webln.sendPayment(asked).then((result) => { record['result'] = { preimage: result.preimage } }, (error: Error) => { record['error'] = error.message })
    })
  }, invoice)
}

export async function clickWebln (view: Page): Promise<void> {
  await view.click('#webln')
}

export async function weblnSeen (site: AppServer, view: Page): Promise<WeblnSeen[]> {
  return await pageCall(site, view, () => (window as unknown as { __weblns: unknown[] }).__weblns.slice()) as WeblnSeen[]
}

/** The call at `index`, once it has come out. */
export async function weblnSettled (site: AppServer, view: Page, index = 0): Promise<WeblnSeen> {
  let last: WeblnSeen = {}
  expect(await waitFor(async () => { last = (await weblnSeen(site, view))[index] ?? last; return last.result !== undefined || last.error !== undefined })).toBe(true)
  return last
}

/** How a call of `window.webln[method]` with `args` came out: `resolved`, or the message it rejected with. */
export async function weblnCall (site: AppServer, view: Page, method: string, ...args: unknown[]): Promise<string> {
  return await pageCall(site, view, async (name: string, given: unknown[]) => {
    try {
      await (window as unknown as { webln: Record<string, (...args: unknown[]) => Promise<unknown>> }).webln[name]?.(...given)
      return 'resolved'
    } catch (error) {
      return (error as Error).message
    }
  }, method, args)
}

/** What the page finds of `window.webln`: its descriptor on `window` and the methods it has. */
export async function weblnShape (site: AppServer, view: Page): Promise<{ present: boolean, writable: boolean | undefined, configurable: boolean | undefined, methods: string[] }> {
  return await pageCall(site, view, () => {
    const own = Object.getOwnPropertyDescriptor(window, 'webln')
    const webln = (window as unknown as { webln?: Record<string, unknown> }).webln
    return { present: webln !== undefined, writable: own?.writable, configurable: own?.configurable, methods: webln === undefined ? [] : Object.keys(webln).filter((name) => typeof webln[name] === 'function').sort() }
  })
}
