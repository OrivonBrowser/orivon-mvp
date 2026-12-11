import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declarationHashOf, readIntegrations } from '../../../loader/manifest/integrations.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { createPageTracker } from '../../children/page-tracker.js'
import { createOnTheFlyChoices } from '../on-the-fly-choices.js'
import { createOnTheFly, declarationCheck } from '../on-the-fly.js'
import { checkDeclaration } from '../install-plan.js'
import type { DeclarationContext } from '../install-plan.js'
import type { RefusalCode } from '../install-refusals.js'
import { standardsWith, withUses } from './plan-support.js'
import { ORIGIN } from './support.js'
import { onTheFlyCryptoDeclarations } from '../../../../test/apps/integrations/onthefly-crypto/site.mjs'

const RUNNING: DeclarationContext = { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: () => undefined, skipRunnableGate: true, onTheFly: true }
const { onTheFly: _running, skipRunnableGate: _seam, ...INSTALLING } = RUNNING
const codesOf = (declaration: Integration, context: DeclarationContext): RefusalCode[] => checkDeclaration(declaration, context).map((refusal) => refusal.code)
const token = (...uses: string[]): Integration => withUses({ type: 'crypto', id: 'token', name: 'Token', codes: ['XMR_0_1@site.example'], entry: 'token.html', onTheFly: true }, ...uses)

describe('a Crypto a site runs for itself', () => {
  it('may answer a coin the site defines and use the person\'s Account', () => {
    expect(codesOf(token('ACCOUNT_0_1'), RUNNING)).toEqual([])
  })

  it('may not answer a coin another site defines', () => {
    const foreign: Integration = { type: 'crypto', id: 'xmr', name: 'Xmr', codes: ['XMR_0_1@bisq.eth'], entry: 'x.html', onTheFly: true }
    expect(codesOf(foreign, RUNNING)).toContain('on-the-fly-coin')
  })

  it('is held, when installed, to the coins Orivon runs an installed Crypto for', () => {
    expect(codesOf(token(), INSTALLING)).toContain('wallet-coin')
  })

  it('may not answer a coin of Orivon\'s own, which only an installed Crypto answers', () => {
    const own: Integration = { type: 'crypto', id: 'eth', name: 'Eth', codes: ['ETH_0_1'], entry: 'eth.html', onTheFly: true }
    expect(codesOf(own, RUNNING)).toEqual(['on-the-fly-coin'])
  })
})

describe('the standard of the on-the-fly fixture', () => {
  const standard = onTheFlyCryptoDeclarations().standard as Integration

  it('is accepted from its own .eth origin and refused from any other', () => {
    const at = (origin: string): DeclarationContext => ({ ...RUNNING, origin })
    expect(checkDeclaration(standard, at('https://tokensite.eth'))).toEqual([])
    expect(codesOf(standard, at('https://othersite.eth'))).toContain('foreign-definer')
  })
})

describe('the Account among the codes a site\'s own integration uses', () => {
  it('is refused to every type that can reach a network, which would carry what the Account derives out', () => {
    const node: Integration = withUses({ type: 'network-node', id: 'n', name: 'N', codes: ['BTC_NET_0_1'], entry: 'n.html', onTheFly: true }, 'ACCOUNT_0_1')
    const resolver: Integration = withUses({ type: 'name-resolution', id: 'r', name: 'R', namespaces: ['eth'], entry: 'r.html', onTheFly: true }, 'ACCOUNT_0_1')
    expect(codesOf(node, RUNNING)).toContain('account-reach')
    expect(codesOf(resolver, RUNNING)).toContain('account-reach')
  })

  it('is left to the checks that were there for a site\'s integration that does not ask for it', () => {
    const node: Integration = withUses({ type: 'network-node', id: 'n', name: 'N', codes: ['BTC_NET_0_1'], entry: 'n.html', onTheFly: true }, 'BTC_NET_0_1')
    expect(codesOf(node, RUNNING)).not.toContain('account-reach')
  })

  it('is refused to a Crypto that also asks for a code that carries data out', () => {
    expect(codesOf(token('ACCOUNT_0_1', 'IPFS_0_1'), RUNNING)).toContain('sends-out')
  })
})

describe('an Account a site declares onTheFly', () => {
  const RAW = { type: 'account', id: 'keys', name: 'Keys', hosting: 'page', entry: 'keys.html', onTheFly: true, descriptors: [{ algorithm: { mode: 'ecdsa', scheme: 'secp256k1', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held: 'here' }, context: { maxPayloadSize: 4096 } }] }
  const read = (): Integration => readIntegrations({ integrations: [RAW] }).integrations?.[0] as Integration
  /** The checks as the browser makes them: no seam, so the hosting and the coins are held to what this build runs. */
  const real: DeclarationContext = { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: () => undefined }
  const ownCrypto: Integration = token('ACCOUNT_0_1')

  function site (...integrations: Integration[]): ReturnType<typeof createOnTheFly> & { readonly choices: ReturnType<typeof createOnTheFlyChoices> } {
    const pages = createPageTracker()
    pages.recordPageOpened(ORIGIN)
    const choices = createOnTheFlyChoices(null)
    const otf = createOnTheFly({
      choices,
      read: async () => ({ kind: 'app', canonicalOrigin: ORIGIN, manifest: { integrations } as never, bytes: new Uint8Array([1]), content: { identity: 'cid:bafyroot', type: 'ipfs', via: 'content', pointersVerified: true } }),
      servedRoot: async () => 'bafyroot',
      check: declarationCheck(() => ({ entries: [], standards: standardsWith(), revocationFor: () => undefined })),
      isInstalled: () => false,
      pages,
      bundles: { stage: async () => { throw new Error('no files are fetched for it') }, hasFetched: () => true, pin: async () => { throw new Error('nothing is pinned for it') }, bundleStorageFor: () => ({}) as never, release: async () => undefined },
      endHost: async () => undefined,
      endVisit: () => undefined,
      forgetGrants: () => undefined,
      providerFor: (choice) => ({ id: choice.declarationId, name: choice.name, where: 'here', codes: choice.codes, call: async () => 'answer' }),
      provides: () => ({}),
      levelOf: async () => 3
    })
    return Object.assign(otf, { choices })
  }

  it('is read by the manifest reader as it is written, onTheFly and its page included', () => {
    expect(read()).toMatchObject({ type: 'account', onTheFly: true, hosting: 'page', entry: 'keys.html' })
  })

  it('is refused, in words that say it must be added first', () => {
    const refused = checkDeclaration(read(), { ...real, onTheFly: true })
    expect(refused.map((each) => each.code)).toEqual(['on-the-fly-keys'])
    expect(refused[0]?.words).toContain('Add it to the browser first')
  })

  it('is never offered for the code it provides, and no start runs for a choice made of it', async () => {
    const fly = site(read())
    expect(await fly.offersFor(ORIGIN, 'ACCOUNT_0_1')).toEqual([])
    const [declaration] = [read()]
    fly.choices.put({ origin: ORIGIN, declarationId: 'keys', declarationHash: declarationHashOf(declaration as Integration), name: 'Keys', codes: ['ACCOUNT_0_1'] })
    await expect(fly.prepare(integrationPrincipal(ORIGIN, 'keys') as never)).rejects.toThrow('Add it to the browser first')
  })

  it('is unaffected once added: the checks of an install do not name it', () => {
    expect(checkDeclaration(read(), real)).toEqual([])
  })

  it('is no reason to refuse a Crypto a site runs for its own coin, which is still offered', async () => {
    expect(codesOf(ownCrypto, { ...real, onTheFly: true })).toEqual([])
    const offers = await site(ownCrypto).offersFor(ORIGIN, 'XMR_0_1@site.example')
    expect(offers.map((offer) => offer.declarationId)).toEqual(['token'])
  })
})
