// A door an installed Crypto declares, in the real shell, with the fixture Account and the fixture Nostr Crypto and its door `TestProviders.CoinProvider`. A call of it is answered one step of the Crypto at a
// time while the browser keeps the question and the sheet: a site that says no is told so, a signature needs the press, a step that asks for a code the door does not name is refused,
// a page that leaves gets no further step, and a request takes at most 64 steps. The Crypto is struck for each broken step and stops at the third, so those come last.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-page-door.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import { pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, questionGone, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay } from '../support/smoke-helpers.mjs'
import { allowOnThisSite } from './ethereum-support.js'
import { NOSTR_CRYPTO_READ_BY, nostrCryptoState } from './nostr-crypto-support.js'
import { launchNostrRig } from './nostr-provider-support.js'
import type { NostrRig } from './nostr-provider-support.js'
import type { Where } from './nostr-support.js'
import { verifies } from './third-party-account-support.js'

/** The steps one request may take. */
const MAX_STEPS = 64

type DoorReply = { readonly ok: true, readonly result: unknown } | { readonly ok: false, readonly code: unknown }

let rig: NostrRig
let site: Where

beforeAll(async () => {
  rig = await launchNostrRig({ fixtures: true, testDoor: true })
}, 180_000)

afterAll(async () => {
  await rig?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's own `window.TestProviders.CoinProvider.request`, settled as a client library would read it. */
async function door (where: Where, method: string, value: unknown = null): Promise<DoorReply> {
  return await pageCall(where.server, where.view, async (name: string, given: unknown): Promise<DoorReply> => {
    const coin = (window as unknown as { TestProviders: { CoinProvider: { request: (name: string, value: unknown) => Promise<unknown> } } }).TestProviders.CoinProvider
    try {
      return { ok: true, result: await coin.request(name, given) }
    } catch (error) {
      return { ok: false, code: (error as { code?: unknown }).code }
    }
  }, method, value)
}

const pageCalls = async (): Promise<number> => (await nostrCryptoState(rig.app)).pageCalls

/** The reply of a request and the calls of `page` it took. */
async function counted (method: string, value: unknown = null): Promise<{ reply: DoorReply, steps: number }> {
  const before = await pageCalls()
  const reply = await door(site, method, value)
  return { reply, steps: await pageCalls() - before }
}

it('[app:page-door-declined] tells a site that says no that the request was declined', async () => {
  const other = await rig.dapp('declines')
  const pending = door(other, 'connect')
  await waitQuestion(rig.app)
  await answerQuestion(rig.app, 'Not now')
  expect(await pending).toEqual({ ok: false, code: 'denied' })
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-connect] asks the person, then answers with the key of the site', async () => {
  // Opened here, after the site that declined, so its tab is the one in front: a question is drawn on the tab the person looks at.
  site = await rig.dapp('door')
  const pending = door(site, 'connect')
  await allowOnThisSite(rig.app)
  const reply = await pending
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  expect((reply as { result: { key: string } }).result.key).toMatch(/^[0-9a-f]{64}$/)
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-sign] signs through the door only after the press on the sheet, read by the Crypto', async () => {
  const pending = door(site, 'sign', 'signed through a door')
  await allowOnThisSite(rig.app)
  const sheet = await waitConfirm(rig.app)
  expect((await readConfirm(sheet)).readBy).toMatch(NOSTR_CRYPTO_READ_BY)
  await pressConfirm(sheet)
  const reply = await pending
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  const signed = (reply as { result: { sig: string, id: string, pubkey: string, content: string } }).result
  expect(signed.content).toBe('signed through a door')
  expect(verifies(signed.sig, signed.id, signed.pubkey)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-left] gives no further step to a request whose page left', async () => {
  const before = await nostrCryptoState(rig.app)
  await pageCall(site.server, site.view, async (): Promise<boolean> => {
    void (window as unknown as { TestProviders: { CoinProvider: { request: (name: string, value: unknown) => Promise<unknown> } } }).TestProviders.CoinProvider.request('wait', 3_000).catch(() => {})
    return true
  })
  await delay(1_000)
  await site.view.goto(`${site.server.origin}/frame.html`)
  await delay(4_000)
  const after = await nostrCryptoState(rig.app)
  expect(after.pageCalls - before.pageCalls).toBe(1)
  expect(after.calls.prepare).toBe(before.calls.prepare)
  await site.view.goto(`${site.server.origin}/`)
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-steps] takes a request of 64 steps and answers it', async () => {
  const { reply, steps } = await counted('walk', MAX_STEPS - 1)
  expect(reply.ok, JSON.stringify(reply)).toBe(true)
  expect(steps).toBe(MAX_STEPS)
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-undeclared] refuses a step that asks for a code the door does not name, with no question', async () => {
  // The person is asked nothing, the step ends as a refusal, and the Crypto words what the page reads of it.
  const { reply, steps } = await counted('forbidden')
  expect(reply).toEqual({ ok: false, code: 'denied' })
  expect(steps).toBe(2)
  expect(await questionGone(rig.app)).toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-too-long] ends a request of 65 steps without taking the 65th', async () => {
  const { reply, steps } = await counted('walk', MAX_STEPS)
  expect(reply).toEqual({ ok: false, code: -32603 })
  expect(steps).toBe(MAX_STEPS)
}, QA_TEST_TIMEOUT_MS)

it('[app:page-door-endless] ends a request that never answers at the same number of steps', async () => {
  const { reply, steps } = await counted('spin')
  expect(reply).toEqual({ ok: false, code: -32603 })
  expect(steps).toBe(MAX_STEPS)
}, QA_TEST_TIMEOUT_MS)
