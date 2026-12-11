// What the on-the-fly specs share: a site that offers integrations to run on the fly, and the subsystem over fakes of what it reads and starts.
import { vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { providesOf } from '../../../integrations/dependency-graph.js'
import type { FirstManifestApp } from '../../../loader/index.js'
import { createPageTracker } from '../../children/page-tracker.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import type { IntegrationBundles } from '../integration-bundles.js'
import { createOnTheFlyChoices } from '../on-the-fly-choices.js'
import { createOnTheFly } from '../on-the-fly.js'
import type { OnTheFlyDeps } from '../on-the-fly.js'
import { ORIGIN } from './support.js'

export const PRICE = { type: 'network-node', id: 'price', name: 'Price node', codes: ['BTC_PRICE_0_1'], entry: 'node.html', onTheFly: true } satisfies Integration
export const PROTO = { type: 'protocol', id: 'proto', name: 'Fixture protocol', schemes: ['fixproto'], followsNames: true, loadingScreen: { title: 'Reading' }, entry: 'protocol.html', onTheFly: true } satisfies Integration
export const NOT_FLY = { type: 'network-node', id: 'plain', name: 'Plain node', codes: ['BTC_NET_0_1'], entry: 'node.html' } satisfies Integration
export const RESOLVER = { type: 'name-resolution', id: 'names', name: 'Names', namespaces: ['.sol', '.bonk'], entry: 'names.html', onTheFly: true } satisfies Integration
export const NODE = integrationPrincipal(ORIGIN, 'price') ?? ''

export const readOf = (integrations: readonly Integration[], cid = 'bafyroot'): FirstManifestApp =>
  ({ kind: 'app', canonicalOrigin: ORIGIN, manifest: { integrations } as never, bytes: new Uint8Array([1]), content: { identity: `cid:${cid}`, type: 'ipfs', via: 'content', pointersVerified: true } })

export interface Rig {
  readonly otf: ReturnType<typeof createOnTheFly>
  readonly pages: ReturnType<typeof createPageTracker>
  readonly choices: ReturnType<typeof createOnTheFlyChoices>
  readonly calls: string[]
  readonly site: { integrations: readonly Integration[], cid: string, served: string | undefined, installed: Set<Principal>, refusals: Array<{ code: string, words: string }> }
  readonly staging: { fail: boolean, hold: Promise<void> | undefined }
}

export function rig (over: Partial<OnTheFlyDeps> = {}): Rig {
  const pages = createPageTracker()
  pages.recordPageOpened(ORIGIN)
  const choices = createOnTheFlyChoices(null)
  const calls: string[] = []
  const site: Rig['site'] = { integrations: [PRICE, NOT_FLY, RESOLVER], cid: 'bafyroot', served: 'bafyroot', installed: new Set(), refusals: [] }
  const staging: Rig['staging'] = { fail: false, hold: undefined }
  const bundles: OnTheFlyDeps['bundles'] = {
    stage: vi.fn(async () => {
      calls.push('stage')
      await staging.hold
      return (staging.fail ? { ok: false, reason: 'offline' } : { ok: true, discard: async () => { calls.push('discard') } }) as never
    }),
    hasFetched: vi.fn(() => true),
    pin: vi.fn(async () => ({ ok: true as const, bundleHash: 'f'.repeat(64) })),
    bundleStorageFor: vi.fn(() => ({}) as never),
    release: vi.fn(async (origin: string) => { calls.push(`release ${origin}`) })
  } satisfies Pick<IntegrationBundles, 'stage' | 'hasFetched' | 'pin' | 'bundleStorageFor' | 'release'>
  const otf = createOnTheFly({
    choices,
    servedRoot: async () => site.served,
    read: async () => readOf(site.integrations, site.cid),
    check: () => site.refusals as never,
    isInstalled: (principal) => site.installed.has(principal),
    pages,
    bundles,
    endHost: async (principal) => { calls.push(`end ${principal}`) },
    endVisit: (principal) => { calls.push(`visit ${principal}`) },
    forgetGrants: (principal) => { calls.push(`forget ${principal}`) },
    providerFor: (choice): CodeProvider => ({ id: `integration:${choice.origin}#${choice.declarationId}`, name: choice.name, where: 'here', codes: choice.codes, call: async () => 'answer' }),
    provides: (declaration) => Object.fromEntries(providesOf(declaration).map((code) => [code, ['price']])),
    levelOf: async () => 3,
    ...over
  })
  return { otf, pages, choices, calls, site, staging }
}

export const none = (): boolean => false
export const SITE = ORIGIN
export async function chosen (r: Rig, integration: Integration = PRICE): Promise<void> {
  const [offer] = await r.otf.offersFor(ORIGIN, integration.type === 'name-resolution' ? 'NAMES_0_1' : 'BTC_PRICE_0_1')
  if (offer === undefined) throw new Error('no offer')
  r.otf.choose(ORIGIN, offer)
}
