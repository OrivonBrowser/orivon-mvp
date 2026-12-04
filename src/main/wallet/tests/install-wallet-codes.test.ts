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
import { SignerService } from '../../../protocols/account-signer/service.js'
import { MNEMONIC_ACCOUNT_ID } from '../builtins.js'
import { installWalletCodes } from '../install-wallet-codes.js'
import { seatedSendBook } from '../send-book-seat.js'
import { createMnemonicAccount } from '../mnemonic-account.js'
import { createTriageStore } from '../triage-store.js'
import type { WalletServices } from '../wallet-subsystem.js'
import { PHRASE_A, make } from './keystore-support.js'

const CODES = ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']
const settled = async (): Promise<void> => { for (let turn = 0; turn < 30; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5)) }

async function setup (options: { privateSession?: boolean, phrase?: boolean } = {}) {
  const made = make({ privateSession: options.privateSession ?? false })
  if (options.phrase !== false) {
    const created = await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Main account', memoryOnly: true })
    if (!created.ok) throw new Error(created.reason)
  }
  const signer = new SignerService()
  const supervisor = { unlock: async (id: string, hex: string) => signer.unlock(id, hex), request: async (id: string, job: never) => await signer.request(id, job), onStarting: () => () => {}, onGone: () => () => {}, processInfo: () => undefined }
  const userData = profile()
  const integrations = createIntegrationsService({ userData, privateSession: options.privateSession ?? false, log: () => {} })
  integrations.seedBuiltIns(describeBuiltins({ modules: OFFICIAL_MODULES }))
  // The build lists no Ethereum Crypto of its own: the one the person installed answers for ETH_0_1.
  integrations.install(installed({ type: 'crypto', id: 'test-ethereum', name: 'Test Ethereum', codes: ['ETH_0_1'] }, 'ETH_0_1'))
  const ctx: SubsystemContext = createSubsystemContext({ getPath: () => userData } as unknown as App)
  const standards = createStandardsService()
  publishStandards(ctx, standards)
  publishIntegrations(ctx, integrations)
  const wallet = {
    keystore: made.keystore,
    account: createMnemonicAccount({ keystore: made.keystore, signer: supervisor, privateSession: options.privateSession ?? false, allowedInPrivate: () => integrations.entries().some((entry) => entry.id === MNEMONIC_ACCOUNT_ID), log: () => {} }),
    signer: supervisor,
    signingLog: new SigningLog({}),
    triage: createTriageStore({ log: () => {} }),
    connections: { switchOff: () => {}, onChange: () => () => {} }
  } as unknown as WalletServices
  installWalletCodes(ctx, { wallet, scores: { operationFor: async () => NOT_RATED }, places: { contentsById: () => undefined, stillOnContents: () => false }, siteScore: async () => ({ level: null }), tell: async () => {}, payLink: async () => ({ kind: 'begun' }) })
  await settled()
  const held = (): string[] => CODES.flatMap((code) => standards.providers.held(code).map((provider) => provider.id))
  const core = (): string[] => CODES.flatMap((code) => standards.providers.coreFor(code).map((provider) => provider.id))
  return { ctx, held, core, integrations, made, standards }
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

  it('come with the Ethereum compatibility shim, published for the control channel even while no Account can answer', async () => {
    const { ctx } = await setup({ phrase: false })
    expect(typeof ctx.compat?.ethereum).toBe('function')
  })

  it('are added for no code while there is no Account: the codes then have no provider and a site that was allowed reads null', async () => {
    const { held } = await setup({ phrase: false })
    expect(held()).toEqual([])
  })

  it('are not added in a private window that did not allow the Account, which has no row', async () => {
    const { held, integrations } = await setup({ privateSession: true, phrase: false })
    expect(integrations.entries().some((entry) => entry.id === MNEMONIC_ACCOUNT_ID)).toBe(false)
    expect(held()).toEqual([])
  })

  it('follow the registry: the Account switched off takes all three away, and on brings them back', async () => {
    const { held, integrations } = await setup()
    integrations.change((entries) => setState(entries, { id: MNEMONIC_ACCOUNT_ID, key: 'account' }, 'off'))
    await settled()
    expect(held()).toEqual([])
    integrations.change((entries) => setState(entries, { id: MNEMONIC_ACCOUNT_ID, key: 'account' }, 'on'))
    await settled()
    expect(held()).toHaveLength(3)
  })

  it('give the browser\'s own answer for the series group of ETH_0_1 apart from the order of providers, and only while the Ethereum one is held', async () => {
    const { held, core, integrations } = await setup()
    expect(core()).toEqual(['builtin-eth-series-wallet'])
    expect(held()).not.toContain('builtin-eth-series-wallet')
    integrations.change((entries) => setState(entries, { id: MNEMONIC_ACCOUNT_ID, key: 'account' }, 'off'))
    await settled()
    expect(core()).toEqual([])
    integrations.change((entries) => setState(entries, { id: MNEMONIC_ACCOUNT_ID, key: 'account' }, 'on'))
    await settled()
    expect(core()).toEqual(['builtin-eth-series-wallet'])
  })

  it('give no answer for the series group while there is no Account', async () => {
    const { core } = await setup({ phrase: false })
    expect(core()).toEqual([])
  })

  it('follow the keystore: an account made after the start brings them', async () => {
    const { held, made } = await setup({ phrase: false })
    expect(held()).toEqual([])
    await made.keystore.importPhrase({ phrase: PHRASE_A, label: 'Main account', memoryOnly: true })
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
})
