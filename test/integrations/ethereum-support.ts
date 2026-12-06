// What a spec of `window.ethereum` needs from a real page: the page's own `request`, settled as the dApp's library would read it.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { answerAndRead, answerQuestion, waitQuestion } from '../support/question-support.js'
import type { QuestionText } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { runCode } from './code-support.js'
import { registerBareSite, startAppServer } from './use-support.js'

/** What the use question says of a code nothing answers. */
const NO_PROVIDER_WORDS = 'No provider yet'

export interface Dapp {
  readonly server: AppServer
  readonly view: Page
}

/** What a request came to: the result, or the code and words of the error it was thrown. */
export type Reply = { readonly ok: true, readonly result: unknown } | { readonly ok: false, readonly code: number | undefined, readonly message: string | undefined, readonly data?: unknown }

/** The page's own `window.ethereum.request`, run as a script the page loaded itself. */
export async function request (where: Dapp, method: string, params?: unknown): Promise<Reply> {
  return await pageCall(where.server, where.view, async (call: { method: string, params?: unknown }): Promise<Reply> => {
    const ethereum = (window as unknown as { ethereum: { request: (args: unknown) => Promise<unknown> } }).ethereum
    try {
      return { ok: true, result: await ethereum.request(call) }
    } catch (error) {
      const thrown = error as { code?: number, message?: string, data?: unknown }
      return { ok: false, code: thrown.code, message: thrown.message, data: thrown.data }
    }
  }, params === undefined ? { method } : { method, params })
}

/** A request refused with this error code, whatever its words. */
export const refused = (code: number): Reply => ({ ok: false, code, message: expect.any(String) as unknown as string })

/** Answers the question the way a person who wants the site to use the wallet does: `Allow on this site`, pressed twice where the question asks for it. Returns what the question said. */
export async function allowOnThisSite (app: ElectronApplication): Promise<QuestionText> {
  return await answerAndRead(app, 'Allow on this site')
}

/**
 * Waits until the wallet answers the Ethereum code. The wallet package adds the providers of its Cryptos once its Account and its Address lists have been read, which a first start takes a few seconds
 * to do, and a page that connects before says there is no account to set up and is remembered as having declined. Asked as a site asks: a fresh loopback site asks for the code, the question says
 * whether anything answers it, and the answer is Not now. Leaves the tab in front on that site.
 */
export async function waitForEthereumProvider (app: ElectronApplication, chrome: Page): Promise<void> {
  const ready = await waitFor(async () => {
    const probe = await startAppServer()
    try {
      await registerBareSite(app, probe.origin, `ethereum-ready-${String(Date.now())}`)
      const view = await visit(app, chrome, `${probe.origin}/`)
      void runCode(probe, view, 'ETH_0_1', [{ fn: 'chainId' }]).catch(() => {})
      const panel = await waitQuestion(app)
      const waiting = (await panel.locator('body').innerText()).includes(NO_PROVIDER_WORDS)
      await answerQuestion(app, 'Not now')
      return !waiting
    } finally {
      await probe.close()
    }
  }, 90_000)
  expect(ready, 'the wallet answers the Ethereum code').toBe(true)
}
