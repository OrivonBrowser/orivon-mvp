// A wallet whose installed Ethereum Crypto is the package's own with its second reading (`createEthTold`), and a person who installed a name resolver that declares the contract
// `REGISTRY`. What is real: what the wallet hands the Crypto (the declaration, the providers' say, the published addresses), the sheet it draws of the answer and what it does once
// the answer is signed. The Crypto's node is the package tests' own world.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationCallContext, NameCallContract } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createEthRules } from '../../../packages/wallet/eth/provider.js'
import { createEthTold } from '../../../packages/wallet/eth/told/rules.js'
import { describing, held, NAMESPACE, nodeWith, REGISTRY } from '../../../packages/wallet/eth/told/tests/world.js'
import type { NodeOptions } from '../../../packages/wallet/eth/told/tests/world.js'
import { nameCallHashOf } from '../../../packages/wallet/eth/told/told-input.js'
import type { MixProvider } from '../../../trust/score-mix.js'
import { installed, ORIGIN, seeded } from '../../integrations/tests/support.js'
import { createDeclarations } from '../crypto-told.js'
import type { PublishedAddresses } from '../published-seat.js'
import { fixtureCrypto } from './one-path-support.js'
import type { FixtureCrypto, Replaced } from './one-path-support.js'
import { walletFixture } from './wallet-fixture.js'
import type { FixtureOptions, WalletFixture } from './wallet-fixture.js'

export const FIRST = 'Attila'
export const SECOND = 'Kann'
export const PRINCIPAL = integrationPrincipal(ORIGIN, 'demo') ?? ''
export const id = (address: string): string => `caip10:eip155:1:${address}`

/** What the person's node answers, which a test may change while the wallet is up. */
export type ToldNode = { -readonly [K in keyof NodeOptions]: NodeOptions[K] }

/** The package's Ethereum Crypto with its second reading, one instance as one page of it is, reading the chain `node` describes at each call. */
export function toldCrypto (node: ToldNode, chain: (fn: string, args: readonly unknown[]) => unknown): FixtureCrypto {
  const second = createEthTold()
  const rules = createEthRules({ told: second.told }) as unknown as Record<string, (context: IntegrationCallContext, ...given: readonly unknown[]) => unknown>
  const context = (): IntegrationCallContext => ({ depth: 1, deadlineAt: Number.POSITIVE_INFINITY, signal: new AbortController().signal, use: nodeWith(node).use }) as unknown as IntegrationCallContext
  const functions = second.functions as unknown as typeof rules
  const replace: Record<string, Replaced> = {
    read: async (args) => await rules['read']?.(context(), ...args),
    landed: async (args) => await functions['landed']?.(context(), ...args),
    codeId: async (args) => await functions['codeId']?.(context(), ...args)
  }
  return fixtureCrypto(replace, (_code, fn, args) => chain(fn, args))
}

export interface ToldWorldOptions extends NodeOptions {
  readonly entries?: readonly IntegrationEntry[]
  readonly contract?: NameCallContract
  readonly providers?: (hash: string) => readonly MixProvider[]
  /** Which integration the router asks for the namespace, for the caller that asks; the resolver itself when the key is left out. */
  readonly answerer?: string | undefined
  readonly revoked?: boolean
  readonly published?: PublishedAddresses
  readonly options?: FixtureOptions
}

export interface ToldWorld {
  readonly fixture: WalletFixture
  readonly node: ToldNode
  readonly crypto: FixtureCrypto
  readonly hash: string
  /** The callers the wallet asked the router's answer for, in order. */
  readonly callers: string[]
}

export const resolverEntries = (contract: NameCallContract): readonly IntegrationEntry[] =>
  seeded(installed({ type: 'name-resolution', id: 'demo', name: 'Demo names', namespaces: [NAMESPACE], contracts: [contract] }, NAMESPACE))

export const confirming = (name: string, hash: string | undefined, first = true): MixProvider => ({ name, first, says: { level: 3 }, ...(hash === undefined ? {} : { nameCalls: [hash] }) })

export async function toldWorld (over: ToldWorldOptions = {}): Promise<ToldWorld> {
  const contract = over.contract ?? describing(held)
  const entries = over.entries ?? resolverEntries(contract)
  const node: ToldNode = { ...over }
  const hash = nameCallHashOf(contract)
  const callers: string[] = []
  const wallet: { fixture?: WalletFixture } = {}
  const crypto = toldCrypto(node, (fn, args) => wallet.fixture?.reply.eth(fn, args))
  const declared = createDeclarations({
    entries: () => entries,
    revoked: () => over.revoked === true,
    answerer: (_namespace, caller) => { callers.push(caller); return 'answerer' in over ? over.answerer : PRINCIPAL }
  })
  const fixture = await walletFixture({ over: { clientFor: crypto.clientFor, declared, ...(over.published === undefined ? {} : { published: over.published }) }, ...over.options })
  wallet.fixture = fixture
  fixture.scores.set(id(REGISTRY), 3)
  fixture.voices.set(id(REGISTRY), (over.providers ?? ((each) => [confirming(FIRST, each)]))(hash))
  return { fixture, node, crypto, hash, callers }
}

/** The lines the wallet logged of the Crypto's note on a name call. */
export const nameCallLines = (fixture: WalletFixture): string[] => fixture.said.filter((line) => line.includes('name call'))
export const UNKNOWN = /^Contract call \(unknown function 0x[0-9a-f]{8}\)$/
