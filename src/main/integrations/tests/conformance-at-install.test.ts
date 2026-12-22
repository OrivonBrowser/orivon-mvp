import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import type { Integration, StandardIntegration } from '../../../contracts/index.js'
import { canonicalJson } from '../../../standards/canonical-json.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { DecoderSpec } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson, streamModuleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { runSchemeConformance } from '../../../standards/schemes/run.js'
import type { SchemeFile } from '../../../standards/schemes/scheme.js'
import { createDecoderRunner } from '../../standards/decoder-runner.js'
import { runDecode } from '../../standards/decoder-host/run-decode.js'
import { goodDecoder, importingDecoder } from '../../standards/decoder-host/tests/wasm-fixtures.js'
import { checkNode, checkProvides, checkStandard, withSiteStandards } from '../conformance-at-install.js'
import type { ConformanceDeps } from '../conformance-at-install.js'
import { checkItem } from '../item-checks.js'
import { FUNCTIONS, HOLDER, OTHER, REGISTRY, SIGNATURES, describing, nodeOver, plain, resolverOf } from './name-call-world.js'

const ORIGIN = 'https://site.example'
const CODE = 'TRADE_0_1@site.example'
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const bytesOf = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

type Wasm = Extract<DecoderSpec, { readonly kind: 'wasm' }>

function tradeModule (decoder?: Wasm): Record<string, any> {
  const module = moduleJson()
  module.code = CODE
  if (decoder !== undefined) module.decoder = decoder
  return module
}

const declare = (file: Uint8Array, over: Partial<StandardIntegration> = {}): StandardIntegration =>
  ({ type: 'standard', id: 'trade', name: 'Trade', code: CODE, module: 'trade.json', hash: sha(file), ...over })

function filesOf (files: Record<string, Uint8Array>): ConformanceDeps['files'] {
  return { origin: ORIGIN, read: async (path, max) => { const file = files[path]; return file === undefined || file.byteLength > max ? undefined : file } }
}

const hexOf = (bytes: number[]): string => bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
// The checks here are of what install does with a decoder's answers, not of the decode's own bounds (run-decode.test.ts), so the worker gets
// a start and a deadline a loaded machine cannot outlast: the browser's own 1 s and 250 ms can run out there and leave a good decoder's vectors unchecked.
const LOADED_MACHINE_MS = 30_000
const runner = createDecoderRunner({ host: { request: async (job) => await runDecode(job, LOADED_MACHINE_MS, LOADED_MACHINE_MS) } })
const registry = createStandardRegistry([])

function depsOver (files: Record<string, Uint8Array>, over: Partial<ConformanceDeps> = {}): ConformanceDeps {
  return { files: filesOf(files), decoders: runner, registry, ...over }
}

describe('checkStandard', () => {
  it('accepts the module the site declared, and reports no tests for a module with no WebAssembly decoder', async () => {
    const file = bytesOf(tradeModule())
    const result = await checkStandard(declare(file), depsOver({ 'trade.json': file }))
    expect(result).toMatchObject({ ok: true, conformance: undefined })
    expect(result.ok && result.module.code).toBe(CODE)
  })

  it('reports the decoder vectors it passed as the tests of the install', async () => {
    const wasm = goodDecoder()
    const decoder: Wasm = { kind: 'wasm', file: 'decoder.wasm', sha256: sha(wasm), export: 'decode', vectors: [{ payload: hexOf([1, 2]), facts: 'Keep 1.2 kB' }, { payload: hexOf([3]), facts: 'Keep 1.2 kB' }] }
    const file = bytesOf(tradeModule(decoder))
    const result = await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': wasm }))
    expect(result).toMatchObject({ ok: true, conformance: { passed: 2, answered: 2, ran: 2, skipped: 0, failed: [] } })
  })

  it('refuses a file the bundle does not hold, and one over the size a module may have', async () => {
    const file = bytesOf(tradeModule())
    expect(await checkStandard(declare(file), depsOver({}))).toMatchObject({ ok: false, refusal: { code: 'file-missing', words: 'trade.json is not among the files https://site.example publishes.' } })
    const big = bytesOf({ ...tradeModule(), description: 'x'.repeat(300 * 1024) })
    expect(await checkStandard(declare(big), depsOver({ 'trade.json': big }))).toMatchObject({ ok: false, refusal: { code: 'file-missing' } })
  })

  it('refuses a file whose hash is not the declared one', async () => {
    const file = bytesOf(tradeModule())
    expect(await checkStandard(declare(file, { hash: 'a'.repeat(64) }), depsOver({ 'trade.json': file }))).toMatchObject({ ok: false, refusal: { code: 'module-hash' } })
  })

  it('accepts the module whatever order its keys are in, since the declared hash is of the file', async () => {
    const file = new TextEncoder().encode(canonicalJson(tradeModule()))
    expect(await checkStandard(declare(file), depsOver({ 'trade.json': file }))).toMatchObject({ ok: true })
  })

  it.each([
    ['text that is not JSON', new TextEncoder().encode('{ not json')],
    ['a module that does not validate', bytesOf({ ...tradeModule(), groups: {} })]
  ])('refuses %s, with the first problem found', async (_what, file) => {
    const result = await checkStandard(declare(file), depsOver({ 'trade.json': file }))
    expect(result).toMatchObject({ ok: false, refusal: { code: 'module-invalid' } })
    expect(!result.ok && result.refusal.words).toMatch(/^trade\.json is not a valid standard: .+/)
  })

  it('refuses a module that defines another code than the declaration names', async () => {
    const file = bytesOf({ ...tradeModule(), code: 'OTHER_0_1@site.example' })
    expect(await checkStandard(declare(file), depsOver({ 'trade.json': file }))).toMatchObject({ ok: false, refusal: { code: 'module-wrong-code', words: 'trade.json defines OTHER_0_1@site.example, and the site declared TRADE_0_1@site.example.' } })
  })

  describe('a WebAssembly decoder', () => {
    const spec = (wasm: Uint8Array, over: Partial<Wasm> = {}): Wasm => ({ kind: 'wasm', file: 'decoder.wasm', sha256: sha(wasm), export: 'decode', vectors: [{ payload: hexOf([1, 2]), facts: 'Keep 1.2 kB' }], ...over })

    it('is refused when its file is not in the bundle or is not the one the module names', async () => {
      const wasm = goodDecoder()
      const file = bytesOf(tradeModule(spec(wasm)))
      expect(await checkStandard(declare(file), depsOver({ 'trade.json': file }))).toMatchObject({ ok: false, refusal: { code: 'file-missing' } })
      expect(await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': goodDecoder('other') }))).toMatchObject({ ok: false, refusal: { code: 'decoder-failed' } })
    })

    it('is refused when it breaks the limits a decoder is held to', async () => {
      const wasm = importingDecoder()
      const file = bytesOf(tradeModule(spec(wasm)))
      expect(await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': wasm }))).toMatchObject({ ok: false, refusal: { code: 'decoder-failed' } })
    })

    it('is refused, naming the test, when a vector gives other facts', async () => {
      const wasm = goodDecoder()
      const file = bytesOf(tradeModule(spec(wasm, { vectors: [{ payload: hexOf([1, 2]), facts: 'Keep 1.2 kB' }, { payload: hexOf([1, 2]), facts: 'Keep 9 kB' }] })))
      const result = await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': wasm }))
      expect(result).toMatchObject({ ok: false, refusal: { code: 'decoder-failed', words: 'The decoder in decoder.wasm gave other facts than the standard says in its test 2.' } })
    })

    it('is refused when this browser has no decoder host to try it in, rather than let in unchecked', async () => {
      const wasm = goodDecoder()
      const file = bytesOf(tradeModule(spec(wasm)))
      const result = await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': wasm }, { decoders: undefined }))
      expect(result).toMatchObject({ ok: false, refusal: { code: 'decoder-unchecked' } })
    })

    it('is refused as not tested when the host is down', async () => {
      const wasm = goodDecoder()
      const file = bytesOf(tradeModule(spec(wasm)))
      const down = createDecoderRunner({ host: { request: async () => ({ ok: false, reason: 'unavailable' }) } })
      const result = await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': wasm }, { decoders: down }))
      expect(result).toMatchObject({ ok: false, refusal: { code: 'decoder-failed', words: 'The decoder in decoder.wasm could not be tested, because the decoder host is not available.' } })
    })
  })
})

describe('checkProvides', () => {
  const official = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
  const score: Integration = { type: 'web3-score', id: 'score', name: 'Score', address: 'https://score.example' }

  it('runs the vectors of the code a score provider provides and reports what passed', async () => {
    const result = await checkProvides(score, 'Score', depsOver({}, { registry: official }))
    expect(result).toEqual({ report: { passed: 1, answered: 0, ran: 1, skipped: 1, failed: [] } })
  })

  it('has nothing to report for an integration that provides no code, or whose module this browser does not hold', async () => {
    expect(await checkProvides({ type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s' }, 'S', depsOver({}, { registry: official }))).toEqual({ report: undefined })
    expect(await checkProvides(score, 'Score', depsOver({}))).toEqual({ report: undefined })
  })

  it('refuses an integration that fails a vector, and reaches the integration through the way it is given', async () => {
    const live: StandardModule = { ...OFFICIAL_MODULES.find((module) => module.code === 'WEB3_SCORE_0_1') } as StandardModule
    const failing = { ...live, behaviour: { ...live.behaviour, vectors: [{ fn: 'websiteScore', args: ['ipfs://x'], expect: { kind: 'equals', value: { provider: 'A', level: 3 } } }] } } as StandardModule
    const registryOf = createStandardRegistry([failing])
    const reached: string[] = []
    const invokeFor = (_integration: Integration, code: string): ConformanceInvoke => async (fn) => { reached.push(`${code}.${fn}`); return { provider: 'A', level: 2 } }
    const result = await checkProvides(score, 'Score', depsOver({}, { registry: registryOf, invokeFor }))
    expect(reached).toEqual(['WEB3_SCORE_0_1.websiteScore'])
    expect(result).toEqual({ refusal: { code: 'conformance-failed', words: 'Score did not pass the tests for WEB3_SCORE_0_1: 1 of 1 failed.', detail: 'websiteScore answered {"level":2,"provider":"A"}, expected {"level":3,"provider":"A"}' } })
  })

  it('says the build cannot run a page or component resolver when it has no way to reach it, rather than failing its tests', async () => {
    const resolver: Integration = { type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'], entry: 'resolver.html' }
    expect(await checkProvides(resolver, 'Sol', depsOver({}, { registry: official }))).toEqual({ refusal: { code: 'not-runnable', words: 'This version of Orivon cannot run name resolution integrations yet.' } })
  })

  it('counts a vector the integration cannot be reached for as failed', async () => {
    const live = OFFICIAL_MODULES.find((module) => module.code === 'WEB3_SCORE_0_1') as StandardModule
    const asks = { ...live, behaviour: { ...live.behaviour, vectors: [{ fn: 'websiteScore', args: ['ipfs://x'], expect: { kind: 'shape' } }] } } as StandardModule
    expect(await checkProvides(score, 'Score', depsOver({}, { registry: createStandardRegistry([asks]) }))).toMatchObject({ refusal: { code: 'conformance-failed' } })
  })

  describe('for a node declared for a profile', () => {
    const node = (codes: string[]): Integration => ({ type: 'network-node', id: 'node', name: 'Node', codes, entry: 'node.html' })
    const refusals = (broadcast: unknown): ConformanceInvoke => async (fn) => {
      if (fn === 'sendRawTransaction' && broadcast !== undefined) return broadcast
      throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' })
    }

    it('runs the vectors of the groups the profile covers, and not those of a group it never claimed', async () => {
      const reached: string[] = []
      const invokeFor = (_integration: Integration, code: string): ConformanceInvoke => async (fn, args) => { reached.push(`${code}.${fn}`); return await refusals(`0x${'11'.repeat(32)}`)(fn, args) }
      const result = await checkProvides(node(['ETH_NET_0_1_READONLY']), 'Node', depsOver({}, { registry: official, invokeFor }))
      expect(reached).toEqual(['ETH_NET_0_1_READONLY.getBalance', 'ETH_NET_0_1_READONLY.getLogs'])
      // The three vectors of the form of an amount are refused by the shape check before the node is asked, so the node is reached by two of the five.
      expect(result).toEqual({ report: { passed: 5, answered: 0, ran: 5, skipped: 4, failed: [] } })
    })

    it('runs the send vector too for a node declared for the whole code', async () => {
      const reached: string[] = []
      const invokeFor = (): ConformanceInvoke => async (fn, args) => { reached.push(fn); return await refusals(undefined)(fn, args) }
      const result = await checkProvides(node(['ETH_NET_0_1']), 'Node', depsOver({}, { registry: official, invokeFor }))
      expect(reached).toEqual(['getBalance', 'getLogs', 'sendRawTransaction'])
      expect(result).toMatchObject({ report: { passed: 6, ran: 6 } })
    })

    it('holds a node declared for the whole code to the groups it answered, and not to the ones it left to the next provider', async () => {
      const reached: string[] = []
      const invokeFor = (): ConformanceInvoke => async (fn, args) => { reached.push(fn); return await refusals(undefined)(fn, args) }
      const asked: string[][] = []
      const answeredGroups = async (_integration: Integration, _code: string, groups: readonly string[]): Promise<readonly string[]> => { asked.push([...groups]); return groups.filter((group) => group !== 'broadcast') }
      const result = await checkProvides(node(['ETH_NET_0_1']), 'Node', depsOver({}, { registry: official, invokeFor, answeredGroups }))
      expect(asked).toEqual([['read', 'broadcast']])
      expect(reached).toEqual(['getBalance', 'getLogs'])
      expect(result).toMatchObject({ report: { passed: 5, ran: 5 } })
    })

    it('refuses in the words of the code and the tests of its groups that failed', async () => {
      const invokeFor = (): ConformanceInvoke => async () => ({ made: 'up' })
      const result = await checkProvides(node(['ETH_NET_0_1_READONLY']), 'Node', depsOver({}, { registry: official, invokeFor }))
      expect(result).toEqual({ refusal: { code: 'conformance-failed', words: 'Node did not pass the tests for ETH_NET_0_1_READONLY: 2 of 5 failed.', detail: 'getBalance answered, expected invalid; getLogs answered, expected limit' } })
    })

    it('stops at the first code that fails and says which', async () => {
      const reached: string[] = []
      const invokeFor = (_integration: Integration, code: string): ConformanceInvoke => async (fn) => { reached.push(code); throw Object.assign(new Error(fn), { code: 'unavailable' }) }
      const result = await checkProvides(node(['ETH_NET_0_1_READONLY', 'BTC_NET_0_1_READONLY']), 'Node', depsOver({}, { registry: official, invokeFor }))
      expect(new Set(reached)).toEqual(new Set(['ETH_NET_0_1_READONLY']))
      expect(result).toMatchObject({ refusal: { words: 'Node did not pass the tests for ETH_NET_0_1_READONLY: 2 of 5 failed.' } })
    })
  })
})

describe('checkProvides for a name resolver', () => {
  const resolver = (codes?: string[]): Integration => ({ type: 'name-resolution', id: 'sol', name: 'Sol', namespaces: ['.sol'], entry: 'resolver.html', ...(codes === undefined ? {} : { codes }) } as Integration)
  const official = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
  const refusing = (reached: string[]) => (_integration: Integration, code: string): ConformanceInvoke => async (fn) => { reached.push(`${code}.${fn}`); throw Object.assign(new Error(fn), { code: 'invalid' }) }

  it('runs the vectors of NAMES_0_1 when it lists no codes', async () => {
    const reached: string[] = []
    const result = await checkProvides(resolver(), 'Sol', depsOver({}, { registry: official, invokeFor: refusing(reached) }))
    expect(reached).toEqual(['NAMES_0_1.resolve'])
    expect(result).toEqual({ report: { passed: 1, answered: 0, ran: 1, skipped: 1, failed: [] } })
  })

  it('runs the vectors of NAMES_0_3 when it lists NAMES_0_3, and not those of NAMES_0_1', async () => {
    const reached: string[] = []
    const result = await checkProvides(resolver(['NAMES_0_3']), 'Sol', depsOver({}, { registry: official, invokeFor: refusing(reached) }))
    expect(reached).toEqual(['NAMES_0_3.resolve'])
    expect(result).toEqual({ report: { passed: 1, answered: 0, ran: 1, skipped: 1, failed: [] } })
  })

  it('runs the vectors of each code it lists, the writing ones of NAMES_0_2 included', async () => {
    const reached: string[] = []
    const result = await checkProvides(resolver(['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3']), 'Sol', depsOver({}, { registry: official, invokeFor: refusing(reached) }))
    expect(new Set(reached.map((call) => call.split('.')[0]))).toEqual(new Set(['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3']))
    expect(reached).toContain('NAMES_0_2.setRecord')
    expect(result).toMatchObject({ report: { failed: [] } })
  })

  it('refuses a resolver that fails the vectors of the code it lists, and names that code', async () => {
    const invokeFor = (): ConformanceInvoke => async () => ({ made: 'up' })
    const result = await checkProvides(resolver(['NAMES_0_3']), 'Sol', depsOver({}, { registry: official, invokeFor }))
    expect(result).toEqual({ refusal: { code: 'conformance-failed', words: 'Sol did not pass the tests for NAMES_0_3: 1 of 1 failed.', detail: 'resolve answered, expected invalid' } })
  })

  it('reports no tests, never a pass, for a code whose standard this build does not hold', async () => {
    const reached: string[] = []
    const withoutNames3 = createStandardRegistry((OFFICIAL_MODULES as readonly StandardModule[]).filter((module) => module.code !== 'NAMES_0_3'))
    const result = await checkProvides(resolver(['NAMES_0_3']), 'Sol', depsOver({}, { registry: withoutNames3, invokeFor: refusing(reached) }))
    expect(reached).toEqual([])
    expect(result).toEqual({ report: undefined })
  })
})

describe('checkProvides for a code with a function that streams', () => {
  const node = (hosting: 'component' | 'page', codes: string[]): Integration => hosting === 'component'
    ? { type: 'network-node', id: 'node', name: 'Node', hosting: 'component', module: 'node.wasm', hash: 'a'.repeat(64), export: 'orivon:integration/provider', codes }
    : { type: 'network-node', id: 'node', name: 'Node', codes, entry: 'node.html' }
  const watching = (): StandardModule => {
    const module = streamModuleJson()
    module.groups.watch = { words: 'Watch new blocks', risk: 2, section: 'read', learns: 'that you watch', privacy: 'the heights you see' }
    module.functions.watchBlocks.group = 'watch'
    module.profiles = { READONLY: ['read'], WATCH: ['read', 'watch'] }
    return module as StandardModule
  }
  const reached: string[] = []
  const invokeFor = (): ConformanceInvoke => async (fn) => { reached.push(fn); throw Object.assign(new Error(fn), { code: 'invalid' }) }

  it('refuses a component that would provide the function, before any test is run, and names the function', async () => {
    reached.length = 0
    const result = await checkProvides(node('component', ['BTC_NET_0_1']), 'Node', depsOver({}, { registry: createStandardRegistry([watching()]), invokeFor }))
    expect(result).toEqual({ refusal: { code: 'component-stream', words: 'Node runs as a WebAssembly component, which cannot stream, and BTC_NET_0_1 has a function that streams (watchBlocks), so it is not added.' } })
    expect(reached).toEqual([])
  })

  it('refuses the profile that covers the group of the function, and takes the one that leaves it out', async () => {
    const registry = createStandardRegistry([watching()])
    expect(await checkProvides(node('component', ['BTC_NET_0_1_WATCH']), 'Node', depsOver({}, { registry, invokeFor }))).toMatchObject({ refusal: { code: 'component-stream' } })
    const readOnly = await checkProvides(node('component', ['BTC_NET_0_1_READONLY']), 'Node', depsOver({}, { registry, invokeFor }))
    expect(readOnly).toMatchObject({ report: { failed: [] } })
  })

  it('does not refuse an integration that runs as a page, which can answer a stream', async () => {
    const registry = createStandardRegistry([watching()])
    const result = await checkProvides(node('page', ['BTC_NET_0_1']), 'Node', depsOver({}, { registry, invokeFor }))
    expect(result).toMatchObject({ report: expect.anything() })
  })
})

describe('checkProvides for a protocol', () => {
  const official = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
  const protocol: Integration = { type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html' }
  const refused = (): Error => Object.assign(new Error('invalid'), { code: 'invalid' })
  /** A provider of `fixproto` alone: what is not its scheme or its mount is refused as invalid. */
  const serving = (): ConformanceInvoke => async (fn, args) => {
    if (fn === 'read' || args[0] !== 'fixproto') throw refused()
    return fn === 'canonical' ? { name: String(args[1]).toLowerCase(), refusal: null } : { mountId: 'm1', identity: null, problem: null, detail: null }
  }
  const spelling = (name: string, value: string): { fn: string, args: unknown[], expect: { kind: 'equals', value: unknown } } =>
    ({ fn: 'canonical', args: ['fixproto', name], expect: { kind: 'equals', value: { name: value, refusal: null } } })

  it('runs the six vectors of PROTOCOL_0_1 through the page, the two that break a shape being refused before the page is asked', async () => {
    const reached: string[] = []
    const invokeFor = (_integration: Integration, code: string): ConformanceInvoke => async (fn, args) => { reached.push(`${code}.${fn}`); return await serving()(fn, args) }
    expect(await checkProvides(protocol, 'Fix', depsOver({}, { registry: official, invokeFor }))).toEqual({ report: { passed: 6, answered: 0, ran: 6, skipped: 0, failed: [] } })
    expect(reached).toEqual(['PROTOCOL_0_1.canonical', 'PROTOCOL_0_1.mount', 'PROTOCOL_0_1.read', 'PROTOCOL_0_1.read'])
  })

  it('says the build cannot run a protocol when it has no way to reach it, and runs a component the same way as a page', async () => {
    expect(await checkProvides(protocol, 'Fix', depsOver({}, { registry: official }))).toEqual({ refusal: { code: 'not-runnable', words: 'This version of Orivon cannot run protocol integrations yet.' } })
    const component: Integration = { type: 'protocol', id: 'wasm', name: 'Wasm', schemes: ['fixproto'], hosting: 'component', module: 'p.wasm', hash: 'a'.repeat(64) }
    const result = await checkProvides(component, 'Wasm', depsOver({}, { registry: official, invokeFor: () => serving() }))
    expect(result).toMatchObject({ report: { passed: 6, failed: [] } })
  })

  it('turns away a provider that answers a scheme it does not serve', async () => {
    const lax: ConformanceInvoke = async (fn, args) => fn === 'mount' ? { mountId: 'm1', identity: null, problem: null, detail: null } : await serving()(fn, args)
    const result = await checkProvides(protocol, 'Fix', depsOver({}, { registry: official, invokeFor: () => lax }))
    expect(result).toEqual({ refusal: { code: 'conformance-failed', words: 'Fix did not pass the tests for PROTOCOL_0_1: 1 of 6 failed.', detail: 'mount answered, expected invalid' } })
  })

  const schemeFileOf = (...vectors: ReturnType<typeof spelling>[]): SchemeFile => ({ format: 'orivon-scheme/1', scheme: 'fixproto', vectors } as unknown as SchemeFile)
  const extraOver = (...vectors: ReturnType<typeof spelling>[]): ConformanceDeps['extraConformance'] => async (_declaration, _code, invoke) => await runSchemeConformance(schemeFileOf(...vectors), invoke)

  it('adds the report of the tests a caller names for the declaration to the module\'s, counts them together, and hands the hook the declaration, the code and the way the page is reached', async () => {
    const seen: Array<[string, string]> = []
    const extraConformance: ConformanceDeps['extraConformance'] = async (declaration, code, invoke) => { seen.push([declaration.id, code]); return await extraOver(spelling('ABC', 'abc'))?.(declaration, code, invoke) }
    const result = await checkProvides(protocol, 'Fix', depsOver({}, { registry: official, invokeFor: () => serving(), extraConformance }))
    expect(result).toEqual({ report: { passed: 7, answered: 1, ran: 7, skipped: 0, failed: [] } })
    expect(seen).toEqual([['fix', 'PROTOCOL_0_1']])
  })

  it('turns the install away when one of those tests fails, counting it with the module\'s', async () => {
    const result = await checkProvides(protocol, 'Fix', depsOver({}, { registry: official, invokeFor: () => serving(), extraConformance: extraOver(spelling('ABC', 'ABC')) }))
    expect(result).toEqual({ refusal: { code: 'conformance-failed', words: 'Fix did not pass the tests for PROTOCOL_0_1: 1 of 7 failed.', detail: 'canonical answered {"name":"abc","refusal":null}, expected {"name":"ABC","refusal":null}' } })
  })

  it('runs only the module\'s vectors when the hook reports nothing', async () => {
    const result = await checkProvides(protocol, 'Fix', depsOver({}, { registry: official, invokeFor: () => serving(), extraConformance: async () => undefined }))
    expect(result).toMatchObject({ report: { ran: 6 } })
  })
})

describe('an integration that declares the contracts of its name system', () => {
  const provider = { isDevEthName: () => false, fetchJson: async () => ({ kind: 'missing' as const }) }
  // A resolver is tested through a host of its own once its contracts are vetted; this one's page refuses what the standard says to refuse.
  const startNode: ConformanceDeps['startNode'] = async () => ({ ok: true, invokeFor: () => async () => { throw Object.assign(new Error('invalid'), { code: 'invalid' }) }, end: async () => undefined })
  const install = async (declaration: Integration, world: Parameters<typeof nodeOver>[0]) =>
    await checkItem(declaration, { provider, conformance: depsOver({}, { chain: { provenRead: nodeOver(world).read }, startNode } as Partial<ConformanceDeps>) })

  it('installs one whose code, address and signatures are the chain\'s', async () => {
    const held = plain()
    expect(await install(resolverOf([describing(held)]), { [REGISTRY]: held })).toMatchObject({ ok: true })
  })

  it('refuses one whose code hash is the code of another address', async () => {
    const held = plain()
    const elsewhere = plain([...SIGNATURES, 'extra(bytes32)'])
    const result = await install(resolverOf([describing(elsewhere)]), { [REGISTRY]: held, [OTHER]: elsewhere })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'contract-code', words: expect.stringContaining('its code is not the code it names') } })
  })

  it('refuses one whose signature is not in the code', async () => {
    const held = plain(SIGNATURES.filter((signature) => signature !== 'claim(bytes32)'))
    const result = await install(resolverOf([describing(held)]), { [REGISTRY]: held })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'contract-code', words: expect.stringContaining('a function it names is not in the code') } })
  })

  it('refuses one that claims transfer(address,uint256), a function the wallet reads itself, though its code and hash are true', async () => {
    const held = plain([...SIGNATURES, 'transfer(address,uint256)'])
    const claiming = { signature: 'transfer(address,uint256)', shape: 'give-name' as const, args: [{ role: 'account' as const }, { role: 'token' as const }], now: HOLDER }
    const result = await install(resolverOf([describing(held, { functions: [...FUNCTIONS, claiming] })]), { [REGISTRY]: held })
    expect(result).toMatchObject({ ok: false, refusal: { code: 'contract-declaration', words: expect.stringContaining('it claims a function the wallet reads itself') } })
  })
})

describe('withSiteStandards', () => {
  const vectorsOf = (view: ReturnType<typeof withSiteStandards>, code: string): unknown => view.lookup(code)?.behaviour.vectors
  const withVectors = (code: string, vectors: readonly unknown[]): StandardModule => {
    const module = moduleJson()
    module.code = code
    module.behaviour.vectors = vectors
    return module as StandardModule
  }
  const A = [{ fn: 'getUTXOs', args: ['aa'], expect: { kind: 'error', code: 'invalid' } }]
  const B = [{ fn: 'getUTXOs', args: ['aa'], expect: { kind: 'error', code: 'limit' } }]

  it('holds a module of the site beside the ones the browser holds', () => {
    const view = withSiteStandards(createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[]), [withVectors(CODE, A)], ORIGIN)
    expect(vectorsOf(view, CODE)).toEqual(A)
    expect(view.lookup('WEB3_SCORE_0_1')).not.toBeNull()
  })

  it('reads the site\'s edited module in place of the one held under a code the site itself defines', () => {
    const held = createStandardRegistry([withVectors(CODE, A)]).asView()
    expect(vectorsOf(withSiteStandards(held, [withVectors(CODE, B)], ORIGIN), CODE)).toEqual(B)
    expect(vectorsOf(held, CODE)).toEqual(A)
  })

  it('keeps the module held under a code another origin defines, whatever the site offers under it', () => {
    const other = 'TRADE_0_1@other.example'
    const held = createStandardRegistry([withVectors(other, A)]).asView()
    expect(withSiteStandards(held, [withVectors(other, B)], ORIGIN)).toBe(held)
  })

  it('keeps an official module, which no site defines, and the module of a code a subdomain defines', () => {
    const official = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[]).asView()
    const bare = withVectors('BTC_NET_0_1', B)
    expect(withSiteStandards(official, [bare], ORIGIN)).toBe(official)
    const held = createStandardRegistry([withVectors('TRADE_0_1@a.site.example', A)]).asView()
    expect(withSiteStandards(held, [withVectors('TRADE_0_1@a.site.example', B)], ORIGIN)).toBe(held)
  })
})

describe('what the checks of a declaration the build carries start', () => {
  const carriedChecks = { describe: () => undefined }
  const wasmSpec = (wasm: Uint8Array, over: Partial<Wasm> = {}): Wasm => ({ kind: 'wasm', file: 'decoder.wasm', sha256: sha(wasm), export: 'decode', vectors: [{ payload: hexOf([1, 2]), facts: 'Keep 1.2 kB' }], ...over })

  it('runs no decoder vector, and still holds the decoder\'s file to its hash and its limits', async () => {
    const wasm = goodDecoder()
    const wrongFacts = wasmSpec(wasm, { vectors: [{ payload: hexOf([1, 2]), facts: 'Keep 9 kB' }] })
    const file = bytesOf(tradeModule(wrongFacts))
    const asked: string[] = []
    const watching = { checkVectors: async () => { asked.push('host'); return { ok: false as const, reason: 'unavailable' as const, index: 0 } } }
    expect(await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': wasm }, { carriedChecks, decoders: watching }))).toMatchObject({ ok: true, conformance: undefined })
    expect(asked).toEqual([])
    expect(await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': wasm }, { carriedChecks, decoders: undefined }))).toMatchObject({ ok: true, conformance: undefined })
    expect(await checkStandard(declare(file), depsOver({ 'trade.json': file, 'decoder.wasm': goodDecoder('other') }, { carriedChecks }))).toMatchObject({ ok: false, refusal: { code: 'decoder-failed' } })
    const bad = importingDecoder()
    const limited = bytesOf(tradeModule(wasmSpec(bad)))
    expect(await checkStandard(declare(limited), depsOver({ 'trade.json': limited, 'decoder.wasm': bad }, { carriedChecks }))).toMatchObject({ ok: false, refusal: { code: 'decoder-failed' } })
  })

  it('still refuses a module whose file is not the declared one', async () => {
    const file = bytesOf(tradeModule())
    expect(await checkStandard(declare(file, { hash: 'f'.repeat(64) }), depsOver({ 'trade.json': file }, { carriedChecks }))).toMatchObject({ ok: false, refusal: { code: 'module-hash' } })
  })

  it('reports no test of an integration that starts no host either, though the arguments of a vector alone settle it', async () => {
    const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])
    const score: Integration = { type: 'web3-score', id: 'score', name: 'Score', address: 'https://score.example' }
    expect(await checkProvides(score, 'Score', depsOver({}, { registry, carriedChecks }))).toEqual({ report: undefined })
  })

  describe('a node', () => {
    const watching = (): StandardModule => {
      const module = streamModuleJson()
      module.groups.watch = { words: 'Watch new blocks', risk: 2, section: 'read', learns: 'that you watch', privacy: 'the heights you see' }
      module.functions.watchBlocks.group = 'watch'
      module.profiles = { READONLY: ['read'], WATCH: ['read', 'watch'] }
      return module as StandardModule
    }
    const component = (codes: string[]): Extract<Integration, { type: 'network-node' }> & { hosting: 'component' } => ({ type: 'network-node', id: 'node', name: 'Node', hosting: 'component', module: 'node.wasm', hash: 'a'.repeat(64), export: 'orivon:integration/provider', codes }) as never
    const hosts: string[] = []
    const startNode = async (): Promise<never> => { hosts.push('started'); throw new Error('no host is started for it') }

    it('starts no host, reports no test, and still refuses the function a component cannot stream', async () => {
      const registry = createStandardRegistry([watching()])
      hosts.length = 0
      expect(await checkNode(component(['BTC_NET_0_1_READONLY']) as never, depsOver({}, { registry, carriedChecks, startNode }))).toEqual({ report: undefined })
      expect(await checkNode(component(['BTC_NET_0_1']) as never, depsOver({}, { registry, carriedChecks, startNode }))).toMatchObject({ refusal: { code: 'component-stream' } })
      expect(hosts).toEqual([])
    })

    it('is as before for an install that is not carried: with no host to start it is refused as not tested', async () => {
      expect(await checkNode(component(['BTC_NET_0_1_READONLY']) as never, depsOver({}, { registry: createStandardRegistry([watching()]) }))).toMatchObject({ refusal: { code: 'node-unchecked' } })
    })
  })
})
