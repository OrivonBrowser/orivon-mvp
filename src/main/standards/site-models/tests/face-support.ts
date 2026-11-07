// What the tests of the site face share: providers written by hand (each lists models and answers `respond` as it is told), the router over the real
// module of `LLM_0_1` and the real half of the broker that counts a day's budget, and the reading of a routed stream.
import { createUseCapability } from '../../../../broker/capabilities/use.js'
import { fail } from '../../../../broker/errors.js'
import { CodeGrantLedger } from '../../../../broker/grants/code-grant-ledger.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../../../../broker/grants/code-grant-storage.js'
import { MeterLedger } from '../../../../broker/grants/meter-ledger.js'
import type { MeterRow, MeterStorage } from '../../../../broker/grants/meter-storage.js'
import { topLevel } from '../../../../standards/call-context.js'
import { createOfficialRegistry } from '../../../../standards/official/index.js'
import type { RoutedStream } from '../../../../broker/use-contracts.js'
import type { Catalogue, CatalogueEntry } from '../../model-providers/model-lists.js'
import type { ModelEntry, ModelFinal, ModelItem, ModelRequest } from '../../model-providers/model-types.js'
import { createStandardRouter } from '../../standard-router.js'
import type { CodeProvider, ProviderContext, ProviderTable } from '../../standard-router.js'
import type { Billing } from '../../who-pays.js'
import { faceTable } from '../site-face.js'

export const MODEL = 'LLM_0_1'
export const SITE = 'https://bisq.eth'
export const OTHER_SITE = 'https://other.eth'
export const KEY = new Uint8Array(32).fill(9)
const never = new AbortController().signal

const known = (name: string): CatalogueEntry => ({ name, contextTokens: 1_000_000, outputTokens: 128_000, tools: true, images: true })
export const CATALOGUE: Catalogue = new Map([
  ['gpt-5', known('GPT-5')],
  ['claude-sonnet-4-5', known('Claude Sonnet 4.5 (latest)')],
  ['claude-sonnet-4-5-20250929', known('Claude Sonnet 4.5')],
  ['claude-sonnet-5-5', known('Claude Sonnet 5.5')]
])

export const model = (id: string, over: Partial<ModelEntry> = {}): ModelEntry => ({ id, name: `${id} as it is named`, contextTokens: 200_000, outputTokens: 64_000, tools: true, images: true, ...over })

export const HELLO: readonly ModelItem[] = [{ type: 'text', text: 'Hello' }, { type: 'text', text: ', world' }]
export const END: ModelFinal = { stopReason: 'end', usage: { inputTokens: 10, outputTokens: 4 } }

export type Respond = (request: ModelRequest, context: ProviderContext) => AsyncGenerator<ModelItem, ModelFinal>
export const answers = (items: readonly ModelItem[] = HELLO): Respond => async function * () { yield * items; return END }
export const failsFirst = (error: unknown): Respond => async function * () { throw error }
/** A provider that refuses the call itself, before it has a stream to give back. */
export const refusesAtOnce = (error: unknown): Respond => () => { throw error }
export const failsAfterFirst = (error: unknown): Respond => async function * () { yield HELLO[0] as ModelItem; throw error }

export interface FakeSpec {
  readonly id: string
  readonly billing?: Billing
  readonly models: readonly ModelEntry[] | (() => Promise<readonly ModelEntry[]>)
  readonly respond?: Respond
  readonly meterOverhead?: number
}
export type Fake = CodeProvider & { readonly asked: Array<{ readonly fn: string, readonly request?: ModelRequest }> }

export function fake (spec: FakeSpec): Fake {
  const asked: Fake['asked'] = []
  return {
    id: spec.id,
    name: `Name of ${spec.id}`,
    where: 'this computer',
    codes: [MODEL],
    ...spec.billing === undefined ? {} : { billing: spec.billing },
    ...spec.meterOverhead === undefined ? {} : { meterOverhead: spec.meterOverhead },
    asked,
    async call (_code, fn, args, context) {
      if (fn === 'models') {
        asked.push({ fn })
        return typeof spec.models === 'function' ? await spec.models() : spec.models.map((each) => ({ ...each }))
      }
      asked.push({ fn, request: args[0] as ModelRequest })
      return (spec.respond ?? answers())(args[0] as ModelRequest, context)
    }
  }
}

function memoryGrants (): CodeGrantStorage {
  const files = new Map<string, readonly PersistedCodeGrant[]>()
  return { read: (principal) => files.get(principal), write: (principal, rows) => { files.set(principal, rows) }, delete: (principal) => { files.delete(principal) }, listPrincipals: () => [...files.keys()] }
}

function memoryMeter (): MeterStorage {
  const files = new Map<string, readonly MeterRow[]>()
  return { read: (principal) => files.get(principal), write: (principal, rows) => { files.set(principal, rows) }, delete: (principal) => { files.delete(principal) }, listPrincipals: () => [...files.keys()] }
}

export interface Rig {
  readonly router: ReturnType<typeof createStandardRouter>
  readonly face: ProviderTable
  /** The order the router asks: change it between calls. */
  order: CodeProvider[]
  allowPerRequest: boolean
  catalogue: () => Promise<Catalogue>
  usedBy: (principal: string) => number
}

/** The router over the face of `order`, with `sites` granted `respond` under a budget. */
export function rig (order: CodeProvider[], over: { budget?: number, sites?: readonly string[] } = {}): Rig {
  const meter = new MeterLedger({ storage: memoryMeter(), now: Date.now })
  const grants = new CodeGrantLedger({ storage: memoryGrants(), now: Date.now, onForget: (principal) => { meter.forget(principal) } })
  const registry = createOfficialRegistry()
  const use = createUseCapability({ ledger: grants, standards: registry, now: Date.now, canonical: (origin) => origin, meter })
  for (const site of over.sites ?? [SITE, OTHER_SITE]) use.grant(site, use.plan(site, [MODEL]), { decision: 'remembered', groups: [{ code: MODEL, groups: ['respond'], budgets: { respond: over.budget ?? 10_000_000 } }] })
  const built: Rig = {
    order,
    allowPerRequest: false,
    catalogue: async () => await Promise.resolve(CATALOGUE),
    usedBy: (principal) => meter.used(principal, MODEL, 'respond'),
    face: undefined as unknown as ProviderTable,
    router: undefined as unknown as Rig['router']
  }
  const inner: ProviderTable = { providersFor: (code) => code === MODEL ? built.order : [], coreFor: () => [] }
  const face = faceTable(inner, { catalogue: async () => await built.catalogue(), key: async () => await Promise.resolve(KEY), allowPerRequest: () => built.allowPerRequest })
  const router = createStandardRouter({ registry: registry.asView(), providers: face, now: Date.now, budgets: () => use.budgets, fallbackToPerRequest: () => built.allowPerRequest })
  return Object.assign(built, { face, router })
}

export const callOf = (fn: string, args: readonly unknown[], caller: string = SITE) => ({ ...topLevel(caller, Date.now(), 20_000), code: MODEL, fn, args })

export interface Read {
  readonly items: ModelItem[]
  readonly final?: ModelFinal
  readonly error?: { readonly code: string, readonly message: string, readonly platformCode?: string }
}

/** A routed stream read to its end, or to the error that ended it (a refusal before the first item included). */
export async function respondOf (rigged: Rig, request: Partial<ModelRequest>, caller: string = SITE): Promise<Read> {
  const input = [{ role: 'user' as const, parts: [{ type: 'text' as const, text: 'Hi' }] }]
  let stream: RoutedStream
  try {
    stream = await rigged.router.forBroker.stream(callOf('respond', [{ input, ...request }], caller), never)
  } catch (error) {
    return { items: [], error: error as Read['error'] & object }
  }
  const items: ModelItem[] = []
  try {
    for (;;) {
      const step = await stream.next()
      if (step.done === true) return { items, final: step.value as ModelFinal }
      items.push(step.value as ModelItem)
    }
  } catch (error) {
    return { items, error: error as Read['error'] & object }
  }
}

export async function modelsOf (rigged: Rig, caller: string = SITE): Promise<ModelEntry[] | Read['error']> {
  try {
    return await rigged.router.forBroker.call(callOf('models', [], caller), never) as ModelEntry[]
  } catch (error) {
    return error as Read['error'] & object
  }
}

export const unavailable = (): Error => fail('unavailable', 'the service said no')
