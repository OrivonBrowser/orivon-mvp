import type { App } from 'electron'
import { describe, expect, it } from 'vitest'
import type { AccountIntegration } from '../../../contracts/index.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { LIST_WAIT_MS } from '../installed-accounts.js'
import { setState } from '../../../integrations/registry-edit.js'
import { NOT_RATED } from '../../../trust/operation-mix.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createSubsystemContext, publishIntegrations, publishStandards } from '../../registry.js'
import type { SubsystemContext } from '../../registry.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { installed, profile } from '../../integrations/tests/support.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { SigningLog } from '../signing-log.js'

import { installWalletCodes } from '../install-wallet-codes.js'
import { seatedSendBook } from '../send-book-seat.js'
import { createTriageStore } from '../triage-store.js'
import type { WalletServices } from '../wallet-subsystem.js'
import { PHRASE_A } from './phrases.js'
import { FIXTURE_ACCOUNT_ID, fixtureAccount, installFixtureAccount } from './test-account.js'

const CODES = ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']
const settled = async (): Promise<void> => { for (let turn = 0; turn < 30; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5)) }

async function setup (options: { privateSession?: boolean, phrase?: boolean } = {}) {
  const userData = profile()
  const integrations = createIntegrationsService({ userData, privateSession: options.privateSession ?? false, log: () => {} })
  integrations.seedBuiltIns(describeBuiltins({ modules: OFFICIAL_MODULES }))
  // The build lists no Ethereum, Bitcoin or Nostr Crypto of its own: the ones the person installed answer for ETH_0_1, BTC_0_1 and NOSTR_0_1.
  integrations.install(installed({ type: 'crypto', id: 'test-ethereum', name: 'Test Ethereum', codes: ['ETH_0_1'] }, 'ETH_0_1'))
  integrations.install(installed({ type: 'crypto', id: 'test-bitcoin', name: 'Test Bitcoin', codes: ['BTC_0_1'] }, 'BTC_0_1'))
  integrations.install(installed({ type: 'crypto', id: 'test-nostr', name: 'Test Nostr', codes: ['NOSTR_0_1'] }, 'NOSTR_0_1'))
  const ctx: SubsystemContext = createSubsystemContext({ getPath: () => userData } as unknown as App)
  const standards = createStandardsService()
  publishStandards(ctx, standards)
  publishIntegrations(ctx, integrations)
  const fixture = fixtureAccount(PHRASE_A)
  // The Account is an installed one: the router answers its list, and its declaration holds the descriptors.
  const router = standards.router as unknown as { callInternal: (...call: unknown[]) => Promise<unknown> }
  router.callInternal = async (_principal, _code, fn) => fn === 'accountList' ? await fixture.account.accountList() : []
  const installAccount = (): void => {
    installFixtureAccount(integrations)
  }
  const wallet = {
    signingLog: new SigningLog({}),
    triage: createTriageStore({ log: () => {} }),
    connections: { switchOff: () => {}, onChange: () => () => {} }
  } as unknown as WalletServices
  installWalletCodes(ctx, { wallet, scores: { operationFor: async () => NOT_RATED }, places: { contentsById: () => undefined, stillOnContents: () => false }, siteScore: async () => ({ level: null }), tell: async () => {} })
  await settled()
  const held = (): string[] => CODES.flatMap((code) => standards.providers.held(code).map((provider) => provider.id))
  const core = (): string[] => CODES.flatMap((code) => standards.providers.coreFor(code).map((provider) => provider.id))
  if (options.phrase !== false) installAccount()
  await settled()
  return { ctx, held, core, integrations, standards, installAccount }
}

describe('the providers of the wallet codes', () => {
  it('are added once an Account can answer for each code', async () => {
    const { held } = await setup()
    expect(held()).toEqual(['builtin-eth-wallet', 'builtin-btc-wallet', 'builtin-nostr-wallet'])
  })

  it('seat a new book of sends for the wallet page at each install', async () => {
    await setup()
    const first = seatedSendBook()
    expect(first).toBeDefined()
    await setup()
    expect(seatedSendBook()).not.toBe(first)
  })

  it('come with the page doors, published for the control channel even while no Account can answer, and with no name of a coin beside them', async () => {
    const { ctx } = await setup({ phrase: false })
    expect(typeof ctx.compat?.doors?.request).toBe('function')
    expect(Object.keys(ctx.compat ?? {})).toEqual(['doors'])
  })

  it('are added for no code while there is no Account: the codes then have no provider and a site that was allowed reads null', async () => {
    const { held } = await setup({ phrase: false })
    expect(held()).toEqual([])
  })

  it('are not added in a private window that holds no Account row', async () => {
    const { held, integrations } = await setup({ privateSession: true, phrase: false })
    expect(integrations.entries().some((entry) => entry.type === 'account' && !entry.builtIn)).toBe(false)
    expect(held()).toEqual([])
  })

  it('follow the registry: the Account switched off takes all three away, and on brings them back', async () => {
    const { held, integrations } = await setup()
    integrations.change((entries) => setState(entries, { id: FIXTURE_ACCOUNT_ID, key: 'account' }, 'off'))
    await settled()
    expect(held()).toEqual([])
    integrations.change((entries) => setState(entries, { id: FIXTURE_ACCOUNT_ID, key: 'account' }, 'on'))
    await settled()
    expect(held()).toHaveLength(3)
  })

  it('give the browser\'s own answer for the series group of ETH_0_1 apart from the order of providers, and only while the Ethereum one is held', async () => {
    const { held, core, integrations } = await setup()
    expect(core()).toEqual(['builtin-eth-series-wallet'])
    expect(held()).not.toContain('builtin-eth-series-wallet')
    integrations.change((entries) => setState(entries, { id: FIXTURE_ACCOUNT_ID, key: 'account' }, 'off'))
    await settled()
    expect(core()).toEqual([])
    integrations.change((entries) => setState(entries, { id: FIXTURE_ACCOUNT_ID, key: 'account' }, 'on'))
    await settled()
    expect(core()).toEqual(['builtin-eth-series-wallet'])
  })

  it('give no answer for the series group while there is no Account', async () => {
    const { core } = await setup({ phrase: false })
    expect(core()).toEqual([])
  })

  it('follow an Account installed after the start: it brings them', async () => {
    const { held, installAccount } = await setup({ phrase: false })
    expect(held()).toEqual([])
    installAccount()
    await settled()
    expect(held()).toHaveLength(3)
  })

  it('follow an installed Account whose list comes after the wait: no registry event is needed', async () => {
    const { held, integrations, standards } = await setup({ phrase: false })
    const declaration: AccountIntegration = {
      type: 'account', id: 'keys', name: 'Keys',
      descriptors: [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-schnorr', capabilities: ['sign', 'nip44-v2'] }, key: { keyList: ['m/44\'/1237\'/{*}'], held: 'here' }, context: { maxPayloadSize: 4096 } }]
    }
    let answer: ((list: unknown) => void) | undefined
    const router = standards.router as unknown as { callInternal: (...call: unknown[]) => Promise<unknown> }
    router.callInternal = async (_principal, _code, fn) => fn === 'accountList' ? await new Promise((resolve) => { answer = resolve }) : []
    expect(integrations.install({ builtIn: false, origin: 'https://keys.example', declaration, declarationHash: declarationHashOf(declaration), key: 'account', installedAt: 2 }).ok).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, LIST_WAIT_MS + 200))
    expect(held()).toEqual([])
    answer?.([{ id: 'one', type: 'fixture', label: 'Keys', createdAt: 1, backedUp: true, state: 'ready' }])
    await settled()
    expect(held()).toContain('builtin-nostr-wallet')
  })

  it('are being decided, for the book to say, while an Account\'s first list is on its way past the wait for it, and no more once the providers followed it', async () => {
    const { held, integrations, standards } = await setup({ phrase: false })
    expect(standards.providers.settling('ETH_0_1'), 'no Account, nothing on its way').toBeUndefined()
    const declaration: AccountIntegration = {
      type: 'account', id: 'keys', name: 'Keys',
      descriptors: [{ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-schnorr', capabilities: ['sign', 'nip44-v2'] }, key: { keyList: ['m/44\'/1237\'/{*}'], held: 'here' }, context: { maxPayloadSize: 4096 } }]
    }
    let answer: ((list: unknown) => void) | undefined
    const router = standards.router as unknown as { callInternal: (...call: unknown[]) => Promise<unknown> }
    router.callInternal = async (_principal, _code, fn) => fn === 'accountList' ? await new Promise((resolve) => { answer = resolve }) : []
    expect(integrations.install({ builtIn: false, origin: 'https://keys.example', declaration, declarationHash: declarationHashOf(declaration), key: 'account', installedAt: 2 }).ok).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, LIST_WAIT_MS + 200))
    expect(held()).toEqual([])
    const waiting = standards.providers.settling('NOSTR_0_1')
    expect(waiting, 'the first list is still being read').toBeDefined()
    expect(standards.providers.settling('SOME_OTHER_0_1'), 'a code the wallet gives no provider for is not on its way').toBeUndefined()
    answer?.([{ id: 'one', type: 'fixture', label: 'Keys', createdAt: 1, backedUp: true, state: 'ready' }])
    await waiting
    expect(held(), 'the providers are in by the time the wait ends').toContain('builtin-nostr-wallet')
    expect(standards.providers.settling('NOSTR_0_1')).toBeUndefined()
  })
})
