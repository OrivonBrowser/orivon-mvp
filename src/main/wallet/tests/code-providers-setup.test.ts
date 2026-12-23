import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { compressedPublicKey } from '../../../wallet/keys/secp256k1.js'
import { ACCOUNT_KEYS_FILE, createAccountKeyPins, scopedPins } from '../account-key-pins.js'
import type { KeyPins } from '../account-key-pins.js'
import { createIntegrationAccount } from '../integration-account.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { PAYEE, storagePlan } from './series-support.js'
import { INTEGRATION, SITE, codeOf, walletFixture } from './wallet-fixture.js'

const message = new TextEncoder().encode('hello from the shop')
const ORIGIN = 'https://acct.example'
const PRINCIPAL = `integration:${ORIGIN}#acct`
const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const declaration: AccountIntegration = {
  type: 'account', id: 'acct', name: 'Test account',
  descriptors: ['secp256k1-ecdsa', 'secp256k1-schnorr'].map((scheme) => ({ algorithm: { mode: 'hd-wallet', scheme, capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held: 'here' }, context: { maxPayloadSize: 1024 } })) as AccountIntegration['descriptors']
}
const row = { id: `${ORIGIN}#acct`, principal: PRINCIPAL, type: 'account', key: 'account', origin: ORIGIN, builtIn: false, name: 'Test account', scope: 'browser', state: 'on', order: 0, declaration, installedAt: 1 } as IntegrationEntry

/** The key the Account answers for a scheme: Schnorr keys are 32 bytes. */
const keyFor = (scheme: string): Uint8Array => scheme === 'secp256k1-schnorr' ? compressedPublicKey(KEY).slice(1) : compressedPublicKey(KEY)

/** The wallet's call path over an installed Account that answers a key for every path, held to the saved keys `pins` gives. */
async function over (pins: KeyPins) {
  const fixture = await walletFixture({ newPath: true })
  const account = createIntegrationAccount({
    entry: () => row,
    call: async (fn, args) => fn === 'accountGetKey' ? { ok: true, publicKey: keyFor((args[1] as { scheme: string }).scheme) } : undefined,
    strike: () => {},
    pins
  })
  vi.spyOn(fixture.service, 'accountOf').mockReturnValue(account)
  return fixture
}

const AWAY = 'no provider can answer this call now'
const failureOf = async (work: Promise<unknown>): Promise<{ code: string, message: string } | undefined> => await work.then(() => undefined, (error: unknown) => error as { code: string, message: string })
const folders: string[] = []
const blockedPins = (): KeyPins => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-setup-'))
  folders.push(dir)
  writeFileSync(join(dir, ACCOUNT_KEYS_FILE), '{"version":2,"pins":{}}')
  return scopedPins(createAccountKeyPins({ dir, log: () => {} }), PRINCIPAL)
}

describe('an installed Account whose saved keys the browser cannot use', () => {
  const notes: NewProblem[] = []
  afterEach(() => {
    setProblemNoter(() => undefined)
    notes.length = 0
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('is refused to the page that asks for an address in the router\'s one wording, opens no sheet, and reaches a report once', async () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const fixture = await over(blockedPins())
    const tab = fixture.newTab(1)
    expect(await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))).toMatchObject({ code: 'unavailable', message: AWAY })
    expect(await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))).toMatchObject({ code: 'unavailable' })
    expect(fixture.sheets).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['account-needs-setup'])
    expect(notes[0]?.area).toBe('wallet')
    expect(`${notes[0]?.summary ?? ''}${notes[0]?.detail ?? ''}`).toMatch(/Integrations page.*row of the Account/)
    expect(`${notes[0]?.summary ?? ''}${notes[0]?.detail ?? ''}`).not.toContain(PRINCIPAL)
  })

  it('signs nothing and opens no sheet when a site asks to sign', async () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const fixture = await over(blockedPins())
    const tab = fixture.newTab(1)
    fixture.auto.answer = 'confirm'
    expect(await failureOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toMatchObject({ code: 'unavailable', message: AWAY })
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent()).toEqual([])
    expect(notes.map((note) => note.code)).toEqual(['account-needs-setup'])
  })

  it('tells the person on the tab of the page, when the page asks to sign, and holds the page\'s answer until the notice is closed', async () => {
    const fixture = await over(blockedPins())
    fixture.noticeAuto.close = false
    const tab = fixture.newTab(1)
    let settled = false
    const call = failureOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab })).then((failure) => { settled = true; return failure })
    for (let turn = 0; turn < 400 && fixture.notices.length === 0; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    expect(fixture.notices).toMatchObject([{ reason: 'needs-setup', origin: SITE, tab }])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).toBe(false)
    expect(fixture.sheets).toEqual([])
    fixture.notices[0]?.close()
    expect(await call).toMatchObject({ code: 'unavailable', message: AWAY })
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent()).toEqual([])
  })

  it('tells the person for each call that would use the key, and for none that only asks for an address', async () => {
    const fixture = await over(blockedPins())
    const tab = fixture.newTab(1)
    await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))
    await failureOf(fixture.call('BTC_0_1', 'getAddresses', [], { tab }))
    await failureOf(fixture.call('NOSTR_0_1', 'getPublicKey', [], { tab }))
    expect(fixture.notices).toEqual([])
    // One tab for each, because a tab that closed the notice is left alone on the site for a while.
    await failureOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab: fixture.newTab(2) }))
    await failureOf(fixture.call('BTC_0_1', 'signMessage', ['prove it'], { tab: fixture.newTab(3) }))
    await failureOf(fixture.call('NOSTR_0_1', 'signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hi' }], { tab: fixture.newTab(4) }))
    expect(fixture.notices.map((notice) => notice.reason)).toEqual(['needs-setup', 'needs-setup', 'needs-setup'])
    expect(fixture.sheets).toEqual([])
  })

  it('tells the person on the tab of the site when an integration asks to store files for it, once, and the integration is refused as any call is', async () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const fixture = await over(blockedPins())
    const tab = fixture.newTab(4)
    const ask = async (): Promise<{ code: string, message: string } | undefined> => await failureOf(fixture.call('ETH_0_1', 'sendPlan', [storagePlan([{ to: PAYEE, data: new Uint8Array(1), gas: 50_000 }])], { caller: INTEGRATION, onBehalfOf: SITE, sender: 4 }))
    expect(await ask()).toMatchObject({ code: 'unavailable', message: AWAY })
    expect(fixture.notices).toMatchObject([{ reason: 'needs-setup', origin: SITE, tab }])
    // The tab that closed the notice is left alone for a while, so a second upload does not put it up again at once.
    expect(await ask()).toMatchObject({ code: 'unavailable' })
    expect(fixture.notices).toHaveLength(1)
    expect(notes.map((note) => note.code)).toEqual(['account-needs-setup'])
    expect(fixture.sheets).toEqual([])
  })

  it('tells nobody when the page has left the site, and the page is still refused', async () => {
    const fixture = await over(blockedPins())
    const tab = fixture.newTab(1)
    tab.alive = false
    expect(await failureOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))).toMatchObject({ code: 'unavailable' })
    expect(fixture.notices).toEqual([])
  })

  it('reaches the report again when the Account works in between and then needs setup again', async () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const state = { backOff: true }
    const pins: KeyPins = {
      get: () => undefined,
      put: () => !state.backOff,
      heldBack: () => state.backOff ? 'the keys saved for this Account cannot be read' : undefined
    }
    const fixture = await over(pins)
    const tab = fixture.newTab(1)
    await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))
    await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))
    expect(notes.map((note) => note.code)).toEqual(['account-needs-setup'])
    state.backOff = false
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))).toBe('resolved')
    state.backOff = true
    await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))
    await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))
    expect(notes.map((note) => note.code)).toEqual(['account-needs-setup', 'account-needs-setup'])
  })

  it('is told on the sheet when it turns to need setup after the person pressed Confirm, and nothing is signed', async () => {
    const held = new Map<string, Uint8Array>()
    const state = { backOff: false }
    const pins: KeyPins = {
      get: (name) => state.backOff ? undefined : held.get(name),
      put: (name, key) => {
        if (state.backOff) return false
        held.set(name, key)
        return true
      },
      heldBack: () => state.backOff ? 'the keys saved for this Account cannot be read' : undefined
    }
    const fixture = await over(pins)
    const tab = fixture.newTab(1)
    const call = failureOf(fixture.call('ETH_0_1', 'signMessage', [message], { tab }))
    for (let turn = 0; turn < 400 && fixture.sheets.length === 0; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5))
    state.backOff = true
    fixture.sheets[0]?.answer('confirm')
    expect(await call).toMatchObject({ code: 'unavailable', message: AWAY })
    expect(fixture.sheets[0]?.failures).toEqual(['This Account needs setup before it can sign. Open the Integrations page and read the row of the Account to see why.'])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is no matter of setup, and says nothing of it, when the key it answers changed', async () => {
    setProblemNoter((problem) => { notes.push(problem); return 'id' })
    const answers = [KEY, Uint8Array.from({ length: 32 }, (_unused, at) => at + 77)]
    const fixture = await walletFixture({ newPath: true })
    let asked = 0
    const account = createIntegrationAccount({
      entry: () => row,
      call: async (fn) => fn === 'accountGetKey' ? { ok: true, publicKey: compressedPublicKey(answers[Math.min(asked++, 1)] ?? KEY) } : undefined,
      strike: () => {},
      pins: scopedPins(createAccountKeyPins({ log: () => {} }), PRINCIPAL)
    })
    vi.spyOn(fixture.service, 'accountOf').mockReturnValue(account)
    const tab = fixture.newTab(1)
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))).toBe('resolved')
    expect(await failureOf(fixture.call('ETH_0_1', 'getAddresses', [], { tab }))).toMatchObject({ code: 'unavailable', message: AWAY })
    expect(notes).toEqual([])
  })
})
