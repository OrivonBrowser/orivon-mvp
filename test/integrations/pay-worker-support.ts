// What the specs of `orivon.pay` from a Worker share: the page and the Worker they serve (./pay-worker-page-entry.ts and
// ./pay-worker-worker-entry.ts, bundled), a button armed with what the Worker is to do on the next click, and what the Worker told the page.
import { expect } from 'vitest'
import type { Page } from 'playwright'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { PAY_REQUEST } from './pay-worker-requests.js'
import type { PayWorkerMessage, PayWorkerOrder, PayWorkerReply } from './pay-worker-worker-entry.js'

export type { PayWorkerOrder, PayWorkerReply as WorkerReply } from './pay-worker-worker-entry.js'
export type WorkerReplyOf<K extends PayWorkerReply['kind']> = Extract<PayWorkerReply, { kind: K }>

const PAGE = { type: 'text/html; charset=utf-8', body: '<!doctype html><title>site</title><body>site<script src="/page.js"></script></body>' }

/** The files of a site whose page starts the Worker and serves its `orivon`, for `startAppServer`. */
export async function workerPayScripts (): Promise<Record<string, { type: string, body: string }>> {
  const decoder = new TextDecoder()
  return {
    '/': PAGE,
    '/page.js': { type: 'text/javascript', body: decoder.decode(await bundleForApp('test/integrations/pay-worker-page-entry.ts')) },
    '/worker.js': { type: 'text/javascript', body: decoder.decode(await bundleForApp('test/integrations/pay-worker-worker-entry.ts')) }
  }
}

export async function workerReplies (site: AppServer, view: Page): Promise<PayWorkerReply[]> {
  return await pageCall(site, view, () => (window as unknown as { __payWorker: { replies: () => unknown[] } }).__payWorker.replies()) as PayWorkerReply[]
}

/** The page's button, armed with what its next real click sends the Worker. */
export async function armWorker (site: AppServer, view: Page, order: Partial<PayWorkerOrder> = {}): Promise<void> {
  const full: PayWorkerOrder = { request: PAY_REQUEST, count: 1, read: true, delayMs: 0, ...order }
  await pageCall(site, view, (asked: PayWorkerOrder) => { (window as unknown as { __payWorker: { arm: (order: PayWorkerOrder) => void } }).__payWorker.arm(asked) }, full)
}

export async function tellWorker (site: AppServer, view: Page, message: PayWorkerMessage): Promise<void> {
  await pageCall(site, view, (asked: PayWorkerMessage) => { (window as unknown as { __payWorker: { ask: (message: PayWorkerMessage) => void } }).__payWorker.ask(asked) }, message)
}

/** What the page itself reads from the `n`th handle it was given for the Worker. */
export async function heldStatus (site: AppServer, view: Page, n: number): Promise<string> {
  return await pageCall(site, view, async (at: number) => await (window as unknown as { __payWorker: { heldStatus: (n: number) => Promise<string> } }).__payWorker.heldStatus(at) as string, n)
}

/** Waits until the Worker has told the page `kind` (for payment `n`, when given), and returns what it said. */
export async function waitWorkerReply<K extends PayWorkerReply['kind']> (site: AppServer, view: Page, kind: K, n?: number, timeoutMs?: number): Promise<WorkerReplyOf<K>> {
  let found: WorkerReplyOf<K> | undefined
  const ok = await waitFor(async () => {
    found = (await workerReplies(site, view)).find((reply): reply is WorkerReplyOf<K> => reply.kind === kind && (n === undefined || (reply as { n?: number }).n === n))
    return found !== undefined
  }, timeoutMs)
  expect(ok, `the Worker told the page ${kind}`).toBe(true)
  return found as WorkerReplyOf<K>
}

/** The Worker ends as a page's does: it is terminated, and the page lets go of whatever the Worker still held. */
export async function endWorker (site: AppServer, view: Page): Promise<void> {
  await pageCall(site, view, async () => { await (window as unknown as { __payWorker: { terminate: () => Promise<void> } }).__payWorker.terminate() })
}
