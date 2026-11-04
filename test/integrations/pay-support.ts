// What the specs of `orivon.pay` share: a button on the page whose real click starts the payments, what the page recorded of each, and the
// notice a private window shows in place of the sheet. Every `orivon.*` call here is made from a script the page loaded itself.
import { expect } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { readQuestion, waitQuestion } from '../support/question-support.js'
import type { QuestionText } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'

export const ETH_TO = '0x52908400098527886E0F7030069857D2E4169EE7'
export const REQUEST = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }] }
export const DENIED_MESSAGE = 'orivon.pay: the payment was not made'

/** What the page recorded of one call to `orivon.pay`: how the call itself ended, then how the payment did. */
export interface PaySeen {
  readonly error?: string
  /** The words the refusal of the call itself came with. */
  readonly message?: string
  readonly id?: string
  readonly ended?: { readonly receipt?: unknown, readonly error?: string, readonly message?: string }
  readonly closed: boolean
  readonly frozen?: boolean
}

/**
 * Puts a button on the page whose click starts `calls` payments at once and records how each came out. The script that runs it is the page's
 * own, so `window.orivon` answers it; the click that reaches it is a real one (`click`), which reaches the browser as input.
 */
export async function armButton (site: AppServer, view: Page, calls = 1, request: unknown = REQUEST): Promise<void> {
  await pageCall(site, view, (asked: unknown, count: number) => {
    const w = window as unknown as { orivon: { pay: (request: unknown) => Promise<{ id: string, done: Promise<unknown>, closed: Promise<void> }> }, __pays: unknown[] }
    w.__pays = []
    document.getElementById('pay')?.remove()
    const button = document.createElement('button')
    button.id = 'pay'
    button.textContent = 'Pay'
    button.style.cssText = 'position:fixed;left:20px;top:20px;width:200px;height:60px'
    document.body.appendChild(button)
    button.addEventListener('click', () => {
      for (let n = 0; n < count; n++) {
        const record: Record<string, unknown> = { closed: false }
        w.__pays.push(record)
        w.orivon.pay(asked).then((payment) => {
          record['id'] = payment.id
          record['frozen'] = Object.isFrozen(payment)
          record['handle'] = payment
          payment.done.then((receipt) => { record['ended'] = { receipt } }, (error: { code?: string, message?: string }) => { record['ended'] = { error: error.code, message: error.message } })
          payment.closed.then(() => { record['closed'] = true }, () => {})
        }, (error: { code?: string, message?: string }) => { record['error'] = error.code; record['message'] = error.message })
      }
    })
  }, request, calls)
}

export async function click (view: Page): Promise<void> {
  await view.click('#pay')
}

export async function seen (site: AppServer, view: Page): Promise<PaySeen[]> {
  return await pageCall(site, view, () => (window as unknown as { __pays: Array<Record<string, unknown>> }).__pays.map((record) => ({
    error: record['error'], message: record['message'], id: record['id'], ended: record['ended'], closed: record['closed'], frozen: record['frozen']
  })) as unknown[]) as PaySeen[]
}

/** What the page reads from the first payment's handle now. */
export async function statusOf (site: AppServer, view: Page, index = 0): Promise<string> {
  return await pageCall(site, view, async (at: number) => await (window as unknown as { __pays: Array<{ handle: { status: () => Promise<string> } }> }).__pays[at]?.handle.status() as string, index)
}

export async function settled (site: AppServer, view: Page, index: number): Promise<PaySeen> {
  let last: PaySeen = { closed: false }
  expect(await waitFor(async () => { last = (await seen(site, view))[index] ?? last; return last.error !== undefined || last.ended !== undefined })).toBe(true)
  return last
}

/** The panel once it shows a payment notice, never the question that came before it. */
export async function waitNotice (app: ElectronApplication): Promise<{ panel: Page, said: QuestionText }> {
  let found: { panel: Page, said: QuestionText } | undefined
  const ok = await waitFor(async () => {
    try {
      const panel = await waitQuestion(app, 3_000)
      const said = await readQuestion(panel)
      if (said.title !== 'Payment') return false
      found = { panel, said }
      return true
    } catch {
      return false
    }
  })
  expect(ok, 'the notice is on screen').toBe(true)
  await (found as { panel: Page }).panel.waitForSelector('.q:not(.arming)')
  return found as { panel: Page, said: QuestionText }
}

/** What a call to `orivon.pay` that no click started came to: the code of the error it rejected with, or `resolved`. */
export async function payOutcome (site: AppServer, view: Page, request: unknown = REQUEST): Promise<string> {
  return await pageCall(site, view, async (asked: unknown) => {
    try {
      await (window as unknown as { orivon: { pay: (request: unknown) => Promise<unknown> } }).orivon.pay(asked)
      return 'resolved'
    } catch (error) {
      return (error as { code?: string }).code ?? String(error)
    }
  }, request)
}

/** Makes the page's own `navigator.userActivation` read active. The page owns that object in the main world; the browser does not read it from there. */
export async function forgeUserActivation (site: AppServer, view: Page): Promise<void> {
  await pageCall(site, view, () => {
    Object.defineProperty(Navigator.prototype, 'userActivation', { configurable: true, get: () => ({ isActive: true, hasBeenActive: true }) })
  })
}
