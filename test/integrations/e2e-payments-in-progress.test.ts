// A payment of two legs that outlives the tab that paid and the run that began it, in the real shell over the test build's fake
// facilitators: the first signature is asked on the paying tab; with that tab closed, the second is asked over orivon://wallet/activity
// and signs only when the person confirms; a no to the second ends the payment and keeps what moved on the panel until it is dismissed;
// a refund that comes due and is answered no stays due, is never started again, and is asked again at the next launch. The signatures
// are real (the Account holds the published BIP-39 test phrase); nothing is sent. The wallet button's mark and the file under
// <profile>/payments are read as a person's tools would. Records of the payments file and of the swaps file that this build cannot read
// are named on the panel and are in their files exactly as they were typed after a payment ends and after the swaps file is rewritten for real;
// a payments file that starts with a byte order mark is read, and a swaps file or a payments file of a version this build does not read stays where it is, with a copy beside it, until the person sets it aside.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-payments-in-progress.test.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab } from '../support/web3site-data-support.js'
import type { AppServer } from './code-support.js'
import { anchorLoaded, anchorOpen, answer, begin, dismiss, hostOf, markOf, outcomes, payingTab, paymentsEnv, problems, setAside, stored, takeRefundIndex, view } from './payments-support.js'

let rpc: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const env = (): Record<string, string> => paymentsEnv(rpc.url)

async function openPayer (app: ElectronApplication, chrome: Parameters<typeof payingTab>[1], id: string): Promise<Awaited<ReturnType<typeof payingTab>>> {
  const tab = await payingTab(app, chrome, id)
  servers.push(tab.site)
  return tab
}

it('asks the second leg over the wallet\'s activity page once the paying tab is gone, signs it only on Confirm, and finishes the payment', async () => {
  const { app, chrome } = await launchShell({ env: env() })
  try {
    const paying = await openPayer(app, chrome, 'pays-two-legs')
    const begun = await begin(app, { origin: paying.origin, sender: paying.sender, legs: 2 })
    expect(begun.ok).toBe(true)

    const first = await waitConfirm(app)
    expect((await readConfirm(first)).asker).toContain(hostOf(paying.origin))
    expect(anchorOpen(app)).toBe(false)
    expect(await waitFor(async () => (await markOf(chrome)) === '1', 15_000)).toBe(true)
    await answer(app, first, 'confirm')
    await closeSiteTab(app, chrome, paying.tabId, paying.origin)

    const second = await waitConfirm(app, true, 60_000)
    expect((await readConfirm(second)).asker).toBe(`A payment in progress (${hostOf(paying.origin)})`)
    expect(await anchorLoaded(app)).toBe(true)
    const now = await view(app)
    expect(now.items).toHaveLength(1)
    expect(now.items[0]?.legs.map((leg) => leg.icon)).toEqual(['done', 'asking'])
    expect(now.items[0]?.title).toBe(`25.00 USD to ${hostOf(paying.origin)}`)
    const file = await stored(app)
    expect(file.payments[0]?.legs.map((leg) => leg.state)).toEqual(['done', 'awaiting-signature'])
    expect(file.payments[0]?.legs[0]?.held?.signedHex).toMatch(/^[0-9a-f]+$/)

    await answer(app, second, 'confirm')
    expect(await waitFor(async () => (await outcomes(app)).length === 1, 60_000)).toBe(true)
    expect((await outcomes(app))[0]?.outcome).toBe('paid')
    expect((await view(app)).items).toEqual([])
    expect(await waitFor(async () => (await markOf(chrome)) === null, 15_000)).toBe(true)
    expect(await problems(app)).toEqual([])
    expect((await stored(app)).payments).toEqual([])
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('ends the payment when the person rejects the second leg, and keeps what moved on the panel until it is dismissed', async () => {
  const { app, chrome } = await launchShell({ env: env() })
  try {
    const paying = await openPayer(app, chrome, 'pays-and-declines')
    await begin(app, { origin: paying.origin, sender: paying.sender, legs: 2 })
    await answer(app, await waitConfirm(app), 'confirm')
    await closeSiteTab(app, chrome, paying.tabId, paying.origin)

    const second = await waitConfirm(app, true, 60_000)
    await answer(app, second, 'reject')
    expect(await waitFor(async () => (await outcomes(app)).length === 1, 30_000)).toBe(true)
    expect((await outcomes(app))[0]?.outcome).toBe('failed')

    const item = (await view(app)).items[0]
    expect(item).toMatchObject({ status: 'stopped', now: 'It stopped: you declined a step.', ifItStops: 'What the earlier steps delivered is in your own wallet.', actions: ['dismiss'] })
    expect(item?.legs.map((leg) => leg.icon)).toEqual(['done', 'failed'])
    expect(await problems(app)).toEqual([])
    expect(await markOf(chrome)).toBeNull()
    expect(await dismiss(app, item?.id ?? '')).toBe(true)
    expect((await view(app)).items).toEqual([])
    expect((await stored(app)).payments).toEqual([])
  } finally {
    await closeElectron(app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('leaves a refund the person answered no to due, never signs the leg again, and asks the refund again at the next launch', async () => {
  const first = await launchShell({ env: env() })
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  let live: ElectronApplication | undefined = first.app
  let origin = ''
  try {
    const paying = await openPayer(first.app, first.chrome, 'locks-and-refunds')
    origin = paying.origin
    const begun = await begin(first.app, { origin, sender: paying.sender, legs: 1, lockLast: true })
    expect(begun.ok).toBe(true)
    await answer(first.app, await waitConfirm(first.app), 'confirm')

    // The lock confirms, the refund is due, and its sheet is on the paying tab: the person says no.
    await answer(first.app, await waitConfirm(first.app, true, 60_000), 'reject')
    expect(await waitFor(async () => (await problems(first.app)).some((problem) => problem.reason === 'waiting-refund'), 30_000)).toBe(true)
    const waiting = (await view(first.app)).items[0]
    expect(waiting).toMatchObject({ status: 'waiting', now: 'Now: your refund is waiting for your signature', ifItStops: 'If it stops: refund after block 870123', actions: ['ask-again'] })
    expect((await stored(first.app)).payments[0]?.legs[0]).toMatchObject({ state: 'refund-pending', held: { phase: 'refund-pending' } })
    expect(await confirmGone(first.app)).toBe(true)

    await closeElectron(first.app, { keepProfile: true })
    live = undefined

    const second = await launchShell({ env: env(), reuseProfile: profile })
    live = second.app
    // The paying tab is not there any more: the refund is asked over the wallet's page, with no second signature of the lock.
    const sheet = await waitConfirm(second.app, true, 60_000)
    expect((await readConfirm(sheet)).asker).toBe(`A payment in progress (${hostOf(origin)})`)
    expect(await anchorLoaded(second.app)).toBe(true)
    expect((await view(second.app)).items[0]?.legs[0]?.icon).toBe('refund')
    await answer(second.app, sheet, 'confirm')
    expect(await waitFor(async () => (await view(second.app)).items[0]?.legs[0]?.icon === 'refunded', 60_000)).toBe(true)
    expect((await view(second.app)).items[0]).toMatchObject({ status: 'stopped', actions: ['dismiss'] })
    expect((await stored(second.app)).payments[0]?.legs[0]?.state).toBe('refunded')
    expect(await confirmGone(second.app)).toBe(true)
  } finally {
    if (live !== undefined) await closeElectron(live).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps the records of its payments file and its swaps file that it cannot read, named on the panel, through a payment that ends', async () => {
  const first = await launchShell({ env: env() })
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  await closeElectron(first.app, { keepProfile: true })

  // Records a newer build wrote, spelled so that writing them again from what was parsed would change their bytes.
  const unreadPayments = ['{ "id": "00000000000003e8",  "legs": "newer", "amount": 25.00 }', '{"id":"00000000000003e9","legs":[ ], "extra": [ 1.0 ]}']
  const unreadSwap = '{ "id": "newerswap",  "refundIndex": 1000, "fee": 1.50, "legs": [ {"k":  "v"} ] }'
  const payments = `{ "version": 1, "payments": [${unreadPayments.join(',\n ')}], "newer": { "x": [1, 2.0] } }`
  const swaps = `{ "version": 2, "nextIndex": 1001, "swaps": [${unreadSwap}], "newer": { "note": [1, 2.0] } }`
  const dir = join(profile, 'payments')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'in-progress.json'), payments)
  writeFileSync(join(dir, 'boltz-swaps.json'), swaps)

  const second = await launchShell({ env: env(), reuseProfile: profile })
  try {
    expect((await view(second.app)).items.map((item) => item.id)).toEqual(['unreadable-0', 'unreadable-1', 'kept-swaps'])
    expect((await view(second.app)).items.at(-1)?.now).toContain('1 record')
    // Two rows that hold nothing of what they say are told apart by their place and the start of the id they give.
    expect((await view(second.app)).items.slice(0, 2).map((item) => item.title)).toEqual(['A saved payment (1, id 00000000)', 'A saved payment (2, id 00000000)'])

    const paying = await openPayer(second.app, second.chrome, 'pays-beside-unread')
    expect((await begin(second.app, { origin: paying.origin, sender: paying.sender, legs: 2 })).ok).toBe(true)
    await answer(second.app, await waitConfirm(second.app), 'confirm')
    await closeSiteTab(second.app, second.chrome, paying.tabId, paying.origin)
    await answer(second.app, await waitConfirm(second.app, true, 60_000), 'confirm')
    expect(await waitFor(async () => (await outcomes(second.app)).length === 1, 60_000)).toBe(true)
    expect((await outcomes(second.app))[0]?.outcome).toBe('paid')

    const after = readFileSync(join(dir, 'in-progress.json'), 'utf8')
    for (const row of unreadPayments) expect(after).toContain(row)
    expect(after.indexOf(unreadPayments[0] as string)).toBeLessThan(after.indexOf(unreadPayments[1] as string))
    expect(after).toContain('"newer":{ "x": [1, 2.0] }')
    expect(readFileSync(join(dir, 'boltz-swaps.json'), 'utf8')).toBe(swaps)
    // A Lightning swap takes a refund key as it begins, which writes the swaps file whole: what it cannot read is in it as it was typed.
    expect(await takeRefundIndex(second.app)).toBe(1001)
    const rewritten = readFileSync(join(dir, 'boltz-swaps.json'), 'utf8')
    expect(rewritten).not.toBe(swaps)
    expect(JSON.parse(rewritten).nextIndex).toBe(1002)
    expect(rewritten).toContain(unreadSwap)
    expect(rewritten).toContain('"newer":{ "note": [1, 2.0] }')
    expect((await view(second.app)).items.map((item) => item.id)).toEqual(['unreadable-0', 'unreadable-1', 'kept-swaps'])
    expect((await problems(second.app)).map((problem) => problem.reason)).toEqual(['unreadable', 'unreadable'])
    expect(await dismiss(second.app, 'unreadable-0')).toBe(true)
    const dismissed = readFileSync(join(dir, 'in-progress.json'), 'utf8')
    expect(dismissed).not.toContain(unreadPayments[0] as string)
    expect(dismissed).toContain(unreadPayments[1] as string)
  } finally {
    await closeElectron(second.app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('reads a payments file that starts with a byte order mark as the file it is, and leaves a swaps file of a version it does not read where it is until the person sets it aside', async () => {
  const first = await launchShell({ env: env() })
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  await closeElectron(first.app, { keepProfile: true })

  const unreadPayment = '{ "id": "00000000000003e8",  "legs": "newer", "amount": 25.00 }'
  const swaps = '{ "version": 3, "nextIndex": 7, "swaps": [ {"id": "newer", "refundIndex": 6} ] }'
  const dir = join(profile, 'payments')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'in-progress.json'), `\ufeff{ "version": 1, "payments": [${unreadPayment}] }`)
  writeFileSync(join(dir, 'boltz-swaps.json'), swaps)

  const second = await launchShell({ env: env(), reuseProfile: profile })
  try {
    const copiesOf = (): string[] => readdirSync(dir).filter((name) => name.startsWith('boltz-swaps.json.unreadable-'))
    expect(readdirSync(dir).filter((name) => name.startsWith('in-progress.json.unreadable-'))).toEqual([])
    expect(copiesOf()).toHaveLength(1)
    expect(readFileSync(join(dir, copiesOf()[0] as string), 'utf8')).toBe(swaps)
    // The file stays where it is: a newer version may read it, and a swap in it may hold coins.
    expect(readFileSync(join(dir, 'boltz-swaps.json'), 'utf8')).toBe(swaps)
    const items = (await view(second.app)).items
    expect(items.map((item) => item.id)).toEqual(['unreadable-0', 'swaps-file'])
    expect(items[1]?.actions).toEqual(['set-aside'])
    expect(readFileSync(join(dir, 'in-progress.json'), 'utf8')).toContain(unreadPayment)
    // Setting the file aside is the person's choice; it moves to its copy, the store goes on with no swap, and the counter, past every index the file names, is on disk at once.
    expect(await setAside(second.app, 'swaps-file')).toBe(true)
    expect(copiesOf()).toHaveLength(1)
    expect(readFileSync(join(dir, copiesOf()[0] as string), 'utf8')).toBe(swaps)
    const counter = JSON.parse(readFileSync(join(dir, 'boltz-swaps.json'), 'utf8')) as { version: number, swaps: unknown[], nextIndex: number }
    expect(counter).toMatchObject({ version: 2, swaps: [] })
    expect(counter.nextIndex).toBeGreaterThanOrEqual(7)
    const after = (await view(second.app)).items
    expect(after.map((item) => item.id)).toEqual(['unreadable-0', 'swaps-aside'])
    expect(after[1]?.now).toContain(copiesOf()[0] as string)
    expect(after[1]?.actions).toEqual([])
    expect(await takeRefundIndex(second.app)).toBeGreaterThanOrEqual(7)
  } finally {
    await closeElectron(second.app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)

it('leaves a payments file of a version it does not read where it is, with a copy beside it, and moves it only when the person sets it aside', async () => {
  const first = await launchShell({ env: env() })
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  await closeElectron(first.app, { keepProfile: true })

  const newer = '{"version":9,"payments":[{"id":"00000000000003e8","legs":"newer"}]}'
  const dir = join(profile, 'payments')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'in-progress.json'), newer)

  const second = await launchShell({ env: env(), reuseProfile: profile })
  try {
    const copiesOf = (): string[] => readdirSync(dir).filter((name) => name.startsWith('in-progress.json.unreadable-'))
    expect(copiesOf()).toHaveLength(1)
    expect(readFileSync(join(dir, 'in-progress.json'), 'utf8')).toBe(newer)
    expect(readFileSync(join(dir, copiesOf()[0] as string), 'utf8')).toBe(newer)
    expect((await view(second.app)).items.map((item) => [item.id, item.actions])).toEqual([['payments-file', ['set-aside']]])
    expect(await setAside(second.app, 'payments-file')).toBe(true)
    expect(readdirSync(dir)).not.toContain('in-progress.json')
    expect(copiesOf()).toHaveLength(1)
    expect((await view(second.app)).items.map((item) => item.id)).toEqual(['unreadable-0'])
  } finally {
    await closeElectron(second.app).catch(() => {})
  }
}, QA_TEST_TIMEOUT_MS)
