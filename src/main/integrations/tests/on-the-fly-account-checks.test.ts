import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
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
