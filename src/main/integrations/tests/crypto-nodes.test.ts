// The node codes a Crypto's declaration names without using them: where the browser sends what the person signed, and what a request of a page door may call as the page. Read over Orivon's own codes.
import { describe, expect, it } from 'vitest'
import type { CryptoIntegration, SignedSend } from '../../../contracts/index.js'
import { BTC_CRYPTO_DECLARATION, ETH_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION } from '../../../packages/wallet/integration/declaration.js'
import { checkDeclaration } from '../install-plan.js'
import type { DeclarationContext } from '../install-plan.js'
import { grantsOf } from '../planned-grants.js'
import { standardsWith } from './plan-support.js'
import { ORIGIN } from './support.js'

const CONTEXT: DeclarationContext = { origin: ORIGIN, entries: [], standards: standardsWith(), revocationFor: () => undefined }
const SEND: SignedSend = { code: 'BTC_0_1', node: 'BTC_NET_0_1', fn: 'broadcastTransaction', takes: 'bytes' }
const coin = (over: Partial<CryptoIntegration>): CryptoIntegration => ({ type: 'crypto', id: 'coin', name: 'Coin', codes: ['BTC_0_1'], hosting: 'worker', entry: 'coin.js', ...over })
const refusals = (declaration: CryptoIntegration): readonly string[] => checkDeclaration(declaration, CONTEXT).map((refusal) => `${refusal.code}: ${refusal.words}`)
const sending = (over: Partial<SignedSend>): readonly string[] => refusals(coin({ sends: [{ ...SEND, ...over }] }))
const door = (...codes: string[]): readonly string[] => refusals(coin({ page: [{ ...BTC_CRYPTO_DECLARATION.page![0]!, codes }] }))

describe('where a Crypto says a signed transaction goes', () => {
  it('may be the function of a chain\'s nodes that takes one, on each chain, and is none of the Crypto\'s uses', () => {
    expect(sending({})).toEqual([])
    for (const node of ['ETH_NET_0_1', 'GNOSIS_NET_0_1', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1']) expect(sending({ node, fn: 'sendRawTransaction' }), node).toEqual([])
  })

  it.each([
    ['a read', { fn: 'getTransaction' }],
    ['a read that takes one text, as a send might', { fn: 'getTransaction', takes: 'hex' }],
    ['a function the code does not have', { fn: 'sendRawTransaction' }],
    ['a member every object has', { fn: 'constructor' }],
    ['the code of the reads alone, which covers no send', { node: 'BTC_NET_0_1_READONLY' }],
    ['a form the function does not take', { takes: 'hex' }],
    ['the store of files', { node: 'IPFS_0_3', fn: 'add' }],
    ['a node that is no chain\'s', { node: 'BOLTZ_NET_0_1', fn: 'createSwap' }],
    ['a code of a third party', { node: 'QUOTE_0_1@bisq.eth', fn: 'act' }],
    ['a code the browser holds no definition of', { node: 'OTHER_NET_0_1' }]
  ] as const)('is refused when it is %s', (_what, over) => {
    expect(sending(over)).toEqual([expect.stringMatching(/^signed-send: Orivon sends what you sign only through/)])
  })
})

describe('the codes a request of a page door may call', () => {
  it('may be a chain\'s node code a site can be given, whole or for its reads', () => {
    expect(door('BTC_NET_0_1', 'BTC_NET_0_1_READONLY', 'ETH_NET_0_1')).toEqual([])
  })

  it.each([['the nodes only the browser asks', 'SEPOLIA_NET_0_1'], ['their reads', 'SEPOLIA_NET_0_1_READONLY'], ['a code of the browser\'s own', 'CRYPTO_RULES_0_2'], ['a code that is no chain\'s', 'IPFS_0_3'],
    ['a code of a third party', 'QUOTE_0_1@bisq.eth'], ['a code the browser holds no definition of', 'OTHER_NET_0_1']])('are refused when one is %s', (_what, code) => {
    expect(door('BTC_NET_0_1', code)).toEqual([expect.stringMatching(new RegExp(`^door-code: .*${code.replace('.', '\\.')}`))])
  })
})

describe('the wallet\'s own Cryptos', () => {
  it('pass both, as anybody\'s would', () => {
    for (const each of [ETH_CRYPTO_DECLARATION, BTC_CRYPTO_DECLARATION, NOSTR_CRYPTO_DECLARATION]) expect(refusals(each), each.id).toEqual([])
  })

  it('say at install, in one line under what they decide, that Orivon sends what is signed and where, then the names sites find each under and what it sees', () => {
    const detail = (declaration: CryptoIntegration): readonly string[] | undefined => grantsOf(declaration, CONTEXT.standards)[0]?.detail?.split('\n')
    const SEES = 'It sees which sites use this coin, and can tell a site you connect what it knows.'
    expect(detail(ETH_CRYPTO_DECLARATION)).toEqual(['Orivon sends the payments you sign to the Ethereum network and the Sepolia network, through your nodes.', 'Sites find it as window.ethereum.', SEES])
    expect(detail(BTC_CRYPTO_DECLARATION)).toEqual(['Orivon sends the payments you sign to the Bitcoin network, through your nodes.', 'Sites find it as window.OrivonProviders.BitcoinProvider.', 'Sites find it as window.webln.', SEES])
    expect(detail(NOSTR_CRYPTO_DECLARATION)).toEqual(['Sites find it as window.nostr.', SEES])
  })
})
