// A wallet call that an Account takes its time over, in the real shell. The browser puts no time of its own on it: an installed Account that answers
// more than a minute after the person confirmed (longer than any call that has a deadline may take) gives the page its signature and is not marked
// failing; and while the Account works the sheet offers Cancel (Escape does the same), which refuses the page as Reject does (error 4001 for
// `window.ethereum`, `denied` for `window.nostr`), tells the Account's own page that the call is over, and closes the sheet. A signature the Account
// gives after that is neither passed on nor logged as signed, and the same signature given in time is the page's answer. An Account that is slow to
// answer its first list of accounts is offered in the question a site's first wallet call draws, as soon as the list comes in; so is one whose first
// list failed, which the browser reads again while the question is open. The Ethereum calls of the dApp go through the fixture Ethereum Crypto of a site
// (`test/apps/integrations/eth-crypto-fixture/`) and its Nostr calls through the fixture Nostr Crypto of another (`test/apps/integrations/crypto-fixture/`), each installed and made the
// Crypto of its code before any site connects, so the signing of `window.ethereum` and of `window.nostr` is built, read and finished by an installed Crypto and not by the one the build carries.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-account-waits.test.ts
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { cancelOffered, confirmGone, pressCancel, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { signingLog } from '../support/wallet-send-pays-support.js'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { ETH_CRYPTO_READ_BY, ethCryptoState, installEthCrypto } from './eth-crypto-support.js'
import { ethNodeOrigin, installEthNode } from './eth-node-support.js'
import { allowOnThisSite, refused, request } from './ethereum-support.js'
import type { Dapp } from './ethereum-support.js'
import { lifetimeOf } from './lifetime-support.js'
import { NOSTR_CRYPTO_READ_BY, installNostrCrypto, nostrCryptoState } from './nostr-crypto-support.js'
import { DECLINED, EVENT, nostr } from './nostr-support.js'
import type { Where } from './nostr-support.js'
import { seam } from './channel-support.js'
import { ETH_NODE_SITE, KEYS_ORIGIN, KEYS_PRINCIPAL, KEYS_SITE, LATE_ORIGIN, LATE_PRINCIPAL, LATE_SITE, RETRY_ORIGIN, RETRY_PRINCIPAL, RETRY_SITE, WAIT_ORIGIN, WAIT_PRINCIPAL, WAIT_SITE, accountState, installFrom, launchAccountRig, misbehave, releaseFirstList, verifies } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { DEVICE_ADDRESS, answerOne, answeredOne, askedOne, deviceSigns, giveDeviceKey } from './third-party-account-series-support.js'
import { registerBareSite, startAppServer } from './use-support.js'

/** An Account that answers this long after it was asked: more than the longest call a deadline allows (60 s), with room to read the sheet at 65 s. */
const SLOW_ANSWER_MS = 75_000
const LONGER_THAN_ANY_DEADLINE_MS = 65_000
/** Where the pictures of the sheet go, for reading what the person sees; nothing is written when the variable is not set. */
const SHOTS = process.env['ORIVON_SHOTS_DIR']

const servers: AppServer[] = []
let run: AccountRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  // The page connects to window.ethereum, which needs a node of Ethereum to read the chain from: the site of one that is a page is installed and put first.
  run = await launchAccountRig({ late: true, ethCrypto: true, ethNode: true, nostrCrypto: true })
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
  await installEthNode(app, ethNodeOrigin(run.rig, ETH_NODE_SITE))
  await installEthCrypto(app, chrome)
  await installNostrCrypto(app, chrome)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Writes a picture of `sheet` for whoever reads the run; the sheet is an overlay page of its own. */
async function shoot (sheet: Page, name: string): Promise<void> {
  if (SHOTS === undefined) return
  mkdirSync(SHOTS, { recursive: true })
  await sheet.screenshot({ path: join(SHOTS, `${name}.png`) }).catch(() => {})
}

/** Installs the Account of the site at `origin` unless it is installed already, so a case passes alone and after the others. */
async function accountInstalled (origin: string, principal: string): Promise<void> {
  if ((await seam<{ ok: boolean }>(app, 'start', principal)).ok) return
  const installed = await installFrom(app, origin, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
}

/** Answers the question of a wallet code with the Account of the site `where` picked and Allow on this site, as a person who has two Accounts called alike does. */
async function allowWith (where: string): Promise<void> {
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  await question.locator('.q .q-option').filter({ hasText: where }).first().click()
  await answerQuestion(app, 'Allow on this site')
}

/** How many requests of `type` the Account of `principal` was asked for (`asked`) or told are over (`cancelled`), counted from the start of its host. */
const countOf = async (principal: string, list: 'asked' | 'cancelled', type: string): Promise<number> => (await accountState(app, principal))[list].filter((each) => each === type).length

/** What the wallet logged of the signatures asked since `from` lines were in the log. */
const loggedSince = async (from: number): Promise<string[]> => (await signingLog(app)).slice(from).map((line) => line.outcome)

const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed by an Account that takes its time' }

/** What a page call that was started and may still be running tells: whether it ended, and how. */
interface PageCall<T> {
  readonly ended: () => Promise<boolean>
  readonly result: () => Promise<{ readonly ok: true, readonly value: T } | { readonly ok: false, readonly code: string }>
}

let startedInPage = 0

/**
 * Starts `fn` in the page as a script the page loaded itself and returns at once; `result` waits for it as long as the test does. The harness's own page call gives up after
 * 30 seconds, which is shorter than the Account takes here, and a call that ends by its time is exactly what this spec must not do.
 */
async function startInPage<T> (server: AppServer, view: Page, fn: (...args: never[]) => Promise<T>, ...args: readonly unknown[]): Promise<PageCall<T>> {
  const marker = `__accountWaits${String(startedInPage++)}`
  server.setAsPageScript(`(async () => {
    try {
      const fn = (${fn.toString()})
      window['${marker}'] = { ok: true, value: await fn(${args.map((arg) => JSON.stringify(arg)).join(', ')}) }
    } catch (error) {
      window['${marker}'] = { ok: false, code: error && typeof error === 'object' && typeof error.code === 'string' ? error.code : String(error) }
    }
  })()`)
  await view.evaluate(({ url, name }: { url: string, name: string }) => {
    const script = document.createElement('script')
    script.src = `${url}?asPage=${encodeURIComponent(name)}`
    document.head.appendChild(script)
  }, { url: `${server.origin}/__as-page-script.js`, name: marker })
  const read = async (): Promise<unknown> => await view.evaluate((name: string) => (window as unknown as Record<string, unknown>)[name], marker)
  return {
    ended: async () => (await read()) !== undefined,
    result: async () => {
      await view.waitForFunction((name: string) => (window as unknown as Record<string, unknown>)[name] !== undefined, marker, { timeout: SLOW_ANSWER_MS + 60_000, polling: 100 })
      return await read() as Awaited<ReturnType<PageCall<T>['result']>>
    }
  }
}

it('[app:wallet-call-waits-as-long-as-the-account-takes] gives the page the signature of an Account that answers more than a minute after Confirm, with the sheet waiting and offering Cancel all along, and does not mark the Account failing', async () => {
  await accountInstalled(KEYS_ORIGIN, KEYS_PRINCIPAL)
  await accountState(app, KEYS_PRINCIPAL)

  const server = await startAppServer()
  servers.push(server)
  await registerBareSite(app, server.origin, 'waits-slow')
  const view = await visit(app, chrome, `${server.origin}/`)
  const steps = async (calls: Parameters<typeof runCode>[3]): Promise<CodeRun> => await runCode(server, view, 'NOSTR_0_1', calls, { groups: ['public-key', 'sign'] })

  const connecting = steps([{ fn: 'getPublicKey' }])
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  await question.locator('.q .q-option').filter({ hasText: 'Fixture Keys' }).first().click()
  await answerQuestion(app, 'Allow on this site')
  const key = ((await connecting).steps[0] as { value: { hex: string } }).value.hex

  await misbehave(app, KEYS_PRINCIPAL, { holdMs: SLOW_ANSWER_MS })
  const signing = await startInPage(server, view, async (asked: string, groups: string[], given: unknown) => {
    const orivon = (window as unknown as { orivon: { use: (code: string, options?: unknown) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> } }).orivon
    const handle = await orivon.use(asked, { groups })
    if (handle === null) throw new Error('the page was given no handle')
    return await handle['signEvent']?.(given) as { pubkey: string, id: string, sig: string }
  }, 'NOSTR_0_1', ['public-key', 'sign'], event)
  const finishedBefore = (await nostrCryptoState(app)).calls.finish
  const sheet = await waitConfirm(app)
  const shown = await readConfirm(sheet)
  expect(shown.payloadRows.join(' ')).toContain('signed by an Account that takes its time')
  expect(shown.readBy, 'the sheet names the installed Crypto that read the event').toMatch(NOSTR_CRYPTO_READ_BY)
  await pressConfirm(sheet)
  expect(await waitFor(async () => (await accountState(app, KEYS_PRINCIPAL)).asked.length === 1, 30_000), 'the Account was never asked').toBe(true)
  const asked = Date.now()
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)
  await shoot(sheet, 'account-waits-cancel-at-start')

  await delay(LONGER_THAN_ANY_DEADLINE_MS - (Date.now() - asked))
  expect(await signing.ended(), 'the call ended before the Account answered').toBe(false)
  expect(await cancelOffered(sheet)).toBe(true)
  await shoot(sheet, 'account-waits-cancel-after-a-minute')

  const signed = await signing.result()
  expect(Date.now() - asked).toBeGreaterThanOrEqual(SLOW_ANSWER_MS - 2_000)
  if (!signed.ok) throw new Error(`the page was refused: ${signed.code}`)
  expect(signed.value.pubkey).toBe(key)
  expect(verifies(signed.value.sig, signed.value.id, signed.value.pubkey)).toBe(true)
  expect((await nostrCryptoState(app)).calls.finish, 'the installed Crypto built the answer the page was given').toBe(finishedBefore + 1)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await lifetimeOf(app, KEYS_PRINCIPAL)).not.toHaveProperty('failing')
  expect((await accountState(app, KEYS_PRINCIPAL)).cancelled).toEqual([])
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: 0 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS + SLOW_ANSWER_MS)

it('[app:wallet-cancel-while-the-account-works] refuses window.nostr\'s signEvent as the person\'s decline when Cancel is pressed after Confirm, and the event the Account signs once it is told the call is over is never passed on', async () => {
  await accountInstalled(KEYS_ORIGIN, KEYS_PRINCIPAL)
  await accountState(app, KEYS_PRINCIPAL)
  const server = await startAppServer()
  servers.push(server)
  const where: Where = { server, view: await visit(app, chrome, `${server.origin}/`) }

  // An answer that takes ten minutes: only the person's Cancel ends the call here.
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: 10 * 60_000 })
  const operations = (await accountState(app, KEYS_PRINCIPAL)).operations.length
  const askedBefore = await countOf(KEYS_PRINCIPAL, 'asked', 'nostr-event')
  const toldBefore = await countOf(KEYS_PRINCIPAL, 'cancelled', 'nostr-event')
  const logged = (await signingLog(app)).length
  const finishedBefore = (await nostrCryptoState(app)).calls.finish
  const signing = nostr(where, 'signEvent', EVENT)
  await allowWith(KEYS_SITE)
  const sheet = await waitConfirm(app)
  expect((await readConfirm(sheet)).readBy, 'the sheet names the installed Crypto that read the event').toMatch(NOSTR_CRYPTO_READ_BY)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await countOf(KEYS_PRINCIPAL, 'asked', 'nostr-event') === askedBefore + 1, 30_000), 'the Account was never asked').toBe(true)
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)
  await shoot(sheet, 'account-waits-cancel-nostr')

  await pressCancel(sheet)
  expect(await signing).toEqual({ ok: false, code: 'denied', message: DECLINED })
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await waitFor(async () => await countOf(KEYS_PRINCIPAL, 'cancelled', 'nostr-event') === toldBefore + 1, 20_000), 'the Account was never told the call is over').toBe(true)
  // The Account goes on and signs the event for real once it is told, as a device that finished what it was doing does: that answer is the browser's to drop.
  expect(await waitFor(async () => (await accountState(app, KEYS_PRINCIPAL)).operations.length === operations + 1, 20_000), 'the Account did not sign after the call was over').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await loggedSince(logged), 'a signature that came after Cancel was logged as signed').toEqual(['rejected'])
  expect((await nostrCryptoState(app)).calls.finish, 'the installed Crypto was asked to finish an answer that came after Cancel').toBe(finishedBefore)
  expect(await lifetimeOf(app, KEYS_PRINCIPAL)).not.toHaveProperty('failing')
  expect(await questionGone(app) && await confirmGone(app)).toBe(true)
  await misbehave(app, KEYS_PRINCIPAL, { holdMs: 0 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:wallet-cancel-while-the-account-works] refuses a dApp\'s personal_sign with 4001 when the person presses Cancel or Escape after Confirm, and the Account\'s page is told the call is over', async () => {
  await accountInstalled(WAIT_ORIGIN, WAIT_PRINCIPAL)
  // The wallet holds an Account to the key it answered first for a path, so the key this Account's device has is given before anything reads it, as the case after this one needs.
  await giveDeviceKey(app, WAIT_PRINCIPAL)
  const server = await startAppServer()
  servers.push(server)
  const dapp: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }

  const connecting = request(dapp, 'eth_requestAccounts')
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  await question.locator('.q .q-option').filter({ hasText: 'Fixture Keys' }).first().click()
  await answerQuestion(app, 'Allow on this site')
  const connected = await connecting
  if (!connected.ok) throw new Error(`the dApp was not connected: ${JSON.stringify(connected)}`)
  const [address] = connected.result as string[]
  expect(address).toMatch(/^0x[0-9a-fA-F]{40}$/)
  expect((await ethCryptoState(app)).calls.addressFromKey, 'the installed Crypto spelled an address').toBeGreaterThan(0)

  // An answer that takes ten minutes: only the person's Cancel ends the call here.
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: 10 * 60_000 })
  const signing = request(dapp, 'personal_sign', [`0x${Buffer.from('Log in to the exchange').toString('hex')}`, address])
  await allowOnThisSite(app)
  const sheet = await waitConfirm(app)
  const shown = await readConfirm(sheet)
  expect(shown.headline).toBe('Sign a message')
  expect(shown.readBy, 'the sheet names the installed Crypto that read the request').toMatch(new RegExp(`^${ETH_CRYPTO_READ_BY}(?: \\(as it names itself\\))?, `))
  // The build's own Crypto quotes the message in its row; only the fixture writes it bare.
  expect(shown.payloadRows, 'the row of the message is the installed Crypto\'s own').toEqual(['Message: Log in to the exchange'])
  await pressConfirm(sheet)
  expect(await waitFor(async () => (await accountState(app, WAIT_PRINCIPAL)).asked.includes('eth-personal-message'), 30_000), 'the Account was never asked').toBe(true)
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)
  await shoot(sheet, 'account-waits-cancel-personal-sign')

  await sheet.locator('.cs-cancel').click({ timeout: 5_000 })
  expect(await signing).toEqual(refused(4001))
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await waitFor(async () => (await accountState(app, WAIT_PRINCIPAL)).cancelled.includes('eth-personal-message'), 20_000), 'the Account was never told the call is over').toBe(true)

  // The same call again, ended by the key: Escape is the person's Cancel while the Account works, and no longer keeps the sheet on screen.
  const again = request(dapp, 'personal_sign', [`0x${Buffer.from('Log in to the exchange again').toString('hex')}`, address])
  const second = await waitConfirm(app)
  await pressConfirm(second)
  const personalSigns = async (key: 'asked' | 'cancelled'): Promise<number> => (await accountState(app, WAIT_PRINCIPAL))[key].filter((each) => each === 'eth-personal-message').length
  expect(await waitFor(async () => await personalSigns('asked') === 2, 30_000), 'the Account was never asked the second time').toBe(true)
  expect(await waitFor(async () => await cancelOffered(second), 20_000), 'the second sheet does not offer Cancel while the Account works').toBe(true)
  await second.keyboard.press('Escape')
  expect(await again).toEqual(refused(4001))
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await waitFor(async () => await personalSigns('cancelled') === 2, 20_000), 'the Account was never told the second call is over').toBe(true)
  expect(await lifetimeOf(app, WAIT_PRINCIPAL)).not.toHaveProperty('failing')
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: 0 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:wallet-cancel-while-the-account-works] answers 4001 to a personal_sign cancelled after Confirm and passes on nothing of the real signature the Account gives once it is told, while the same kind of signature given in time is the page\'s answer', async () => {
  await accountInstalled(WAIT_ORIGIN, WAIT_PRINCIPAL)
  // The Account's device holds a key of its own that the spec knows, so the spec can give the signature a real device would.
  await giveDeviceKey(app, WAIT_PRINCIPAL)
  const server = await startAppServer()
  servers.push(server)
  const dapp: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }

  const connecting = request(dapp, 'eth_requestAccounts')
  await allowWith(WAIT_SITE)
  const connected = await connecting
  if (!connected.ok) throw new Error(`the dApp was not connected: ${JSON.stringify(connected)}`)
  const [address] = connected.result as string[]
  expect(address?.toLowerCase()).toBe(DEVICE_ADDRESS)

  const logged = (await signingLog(app)).length
  const finishedBefore = (await ethCryptoState(app)).calls.finish
  // The device was asked, and answered, in the cases before this one too: what this case reads is what comes after these.
  const askedOfDevice = (await askedOne(app, WAIT_PRINCIPAL)).length
  const answeredByDevice = (await answeredOne(app, WAIT_PRINCIPAL)).length
  const personal = (text: string): unknown[] => [`0x${Buffer.from(text).toString('hex')}`, address]
  // In time, the device's signature is what the page is given.
  const inTime = request(dapp, 'personal_sign', personal('Log in to the exchange'))
  await allowOnThisSite(app)
  await pressConfirm(await waitConfirm(app))
  expect(await waitFor(async () => (await askedOne(app, WAIT_PRINCIPAL)).length === askedOfDevice + 1, 30_000), 'the Account was never asked').toBe(true)
  await answerOne(app, WAIT_PRINCIPAL, deviceSigns((await askedOne(app, WAIT_PRINCIPAL))[askedOfDevice] as Parameters<typeof deviceSigns>[0]))
  const given = await inTime
  expect(given.ok && typeof given.result === 'string' && /^0x[0-9a-f]{130}$/.test(given.result), JSON.stringify(given)).toBe(true)
  expect((await ethCryptoState(app)).calls.finish, 'the installed Crypto built the answer the page was given').toBe(finishedBefore + 1)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)

  // Cancelled, the same device still answers, and its signature comes after the page was refused.
  const askedBefore = await countOf(WAIT_PRINCIPAL, 'asked', 'eth-personal-message')
  const toldBefore = await countOf(WAIT_PRINCIPAL, 'cancelled', 'eth-personal-message')
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: 10 * 60_000, answerAfterCancel: true })
  const late = request(dapp, 'personal_sign', personal('Log in to the exchange again'))
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await countOf(WAIT_PRINCIPAL, 'asked', 'eth-personal-message') === askedBefore + 1, 30_000), 'the Account was never asked the second time').toBe(true)
  expect(await waitFor(async () => await cancelOffered(sheet), 20_000), 'the sheet does not offer Cancel while the Account works').toBe(true)
  await pressCancel(sheet)
  expect(await late).toEqual(refused(4001))
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  expect(await waitFor(async () => await countOf(WAIT_PRINCIPAL, 'cancelled', 'eth-personal-message') === toldBefore + 1, 20_000), 'the Account was never told the call is over').toBe(true)
  expect(await waitFor(async () => (await askedOne(app, WAIT_PRINCIPAL)).length === askedOfDevice + 2, 20_000), 'the device did not go on after the call was over').toBe(true)
  await answerOne(app, WAIT_PRINCIPAL, deviceSigns((await askedOne(app, WAIT_PRINCIPAL))[askedOfDevice + 1] as Parameters<typeof deviceSigns>[0]))
  expect(await waitFor(async () => (await answeredOne(app, WAIT_PRINCIPAL)).length === answeredByDevice + 2, 20_000), 'the Account did not give its signature after the call was over').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(await loggedSince(logged), 'a signature that came after Cancel was logged as signed').toEqual(['signed', 'rejected'])
  expect((await ethCryptoState(app)).calls.finish, 'the installed Crypto was asked to finish an answer that came after Cancel').toBe(finishedBefore + 1)
  expect(await lifetimeOf(app, WAIT_PRINCIPAL)).not.toHaveProperty('failing')
  expect(await questionGone(app) && await confirmGone(app)).toBe(true)
  await misbehave(app, WAIT_PRINCIPAL, { holdMs: 0, answerAfterCancel: false })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:wallet-question-offers-an-account-that-answers-late] draws the first question of a site without an Account whose list has not come in, offers that Account in the same question once it has, and connects the site with the account the person picks', async () => {
  const server = await startAppServer()
  servers.push(server)
  await registerBareSite(app, server.origin, 'waits-late')
  const dapp: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }
  // The browser asks the Account for its list as soon as it is installed, and the Account does not answer until the spec lets it. Accounts the cases before installed answer at once,
  // so the question may already list them: what this case follows is the row of the one that is late.
  const installed = await installFrom(app, LATE_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')

  const connecting = request(dapp, 'eth_requestAccounts')
  const question = await waitQuestion(app)
  const lateRow = question.locator('.q .q-option').filter({ hasText: LATE_SITE })
  expect(await lateRow.count(), 'the question was drawn with the Account whose list had not come in').toBe(0)
  await shoot(question, 'account-late-list-before')

  await releaseFirstList(app, LATE_PRINCIPAL)
  await lateRow.first().waitFor({ timeout: 20_000 })
  expect(await question.locator('.q-options-label').textContent()).toBe('Answered by')
  // Nothing is picked for the person: the row that came in is not the one on, and exactly one row is.
  expect(await lateRow.first().getAttribute('aria-checked')).toBe('false')
  expect(await question.locator('.q .q-option[aria-checked="true"]').count()).toBe(1)
  await question.waitForSelector('.q:not(.arming)')
  await shoot(question, 'account-late-list-after')
  await lateRow.first().click()
  await answerQuestion(app, 'Allow on this site')

  const connected = await connecting
  if (!connected.ok) throw new Error(`the dApp was not connected: ${JSON.stringify(connected)}`)
  const [address] = connected.result as string[]
  expect(address).toMatch(/^0x[0-9a-fA-F]{40}$/)
  expect(address?.toLowerCase(), 'the site was connected with the built-in account').not.toBe('0x9858effd232b4033e47d90003d41ec34ecaeda94')
  expect((await accountState(app, LATE_PRINCIPAL)).keyReads, 'the Account was never asked for the key').toBeGreaterThan(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:wallet-question-reads-a-failed-account-list-again] offers in the open question of a site an Account whose first list failed, read again while the question is open, and connects the site with the account the person picks', async () => {
  const server = await startAppServer()
  servers.push(server)
  await registerBareSite(app, server.origin, 'waits-retry')
  const dapp: Dapp = { server, view: await visit(app, chrome, `${server.origin}/`) }
  // The Account's first list is held until the spec lets it go, and then ends in an error: the question is drawn without it, as it is for a host that could not be started.
  const installed = await installFrom(app, RETRY_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')

  const connecting = request(dapp, 'eth_requestAccounts')
  const question = await waitQuestion(app)
  const retryRow = question.locator('.q .q-option').filter({ hasText: RETRY_SITE })
  expect(await retryRow.count(), 'the question was drawn with the Account whose first list had not come in').toBe(0)

  await releaseFirstList(app, RETRY_PRINCIPAL)
  // Only the browser asks the Account again: the question's own read came before, and no page call or later question does.
  await retryRow.first().waitFor({ timeout: 30_000 })
  expect((await accountState(app, RETRY_PRINCIPAL)).listReads, 'the first list failed and one more read answered').toBe(2)
  expect(await question.locator('.q-options-label').textContent()).toBe('Answered by')
  expect(await retryRow.first().getAttribute('aria-checked')).toBe('false')
  expect(await question.locator('.q .q-option[aria-checked="true"]').count()).toBe(1)
  await question.waitForSelector('.q:not(.arming)')
  await shoot(question, 'account-retried-list-after')
  await retryRow.first().click()
  await answerQuestion(app, 'Allow on this site')

  const connected = await connecting
  if (!connected.ok) throw new Error(`the dApp was not connected: ${JSON.stringify(connected)}`)
  const [address] = connected.result as string[]
  expect(address).toMatch(/^0x[0-9a-fA-F]{40}$/)
  expect(address?.toLowerCase(), 'the site was connected with the built-in account').not.toBe('0x9858effd232b4033e47d90003d41ec34ecaeda94')
  expect((await accountState(app, RETRY_PRINCIPAL)).keyReads, 'the Account was never asked for the key').toBeGreaterThan(0)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
