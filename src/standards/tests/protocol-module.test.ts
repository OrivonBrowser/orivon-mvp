// PROTOCOL_0_1: every bound of its schema is held in both directions (what the browser sends, what an integration answers), and the
// vectors it carries are shaped as a provider can pass them with no network and no scheme of its own.
import { describe, expect, it } from 'vitest'
import { checkArgs, checkResult } from '../call-shape.js'
import { runConformance } from '../conformance.js'
import type { ConformanceInvoke } from '../conformance.js'
import { effectiveRisk } from '../floors.js'
import type { FunctionSpec, StandardModule } from '../module-format.js'
import { createOfficialRegistry, OFFICIAL_MODULES } from '../official/index.js'
import { validateModule } from '../validate-module.js'

const module = OFFICIAL_MODULES.find((candidate) => candidate.code === 'PROTOCOL_0_1') as StandardModule
const canonical = module.functions.canonical as FunctionSpec
const mount = module.functions.mount as FunctionSpec
const read = module.functions.read as FunctionSpec

class Coded extends Error {
  constructor (readonly code: string) { super(code) }
}

const string = (length: number): string => 'a'.repeat(length)
const accepts = (fn: FunctionSpec, args: readonly unknown[]): boolean => checkArgs(fn, args).ok
const answers = (fn: FunctionSpec, value: unknown): boolean => checkResult(fn, value).ok

describe('PROTOCOL_0_1 as a module', () => {
  it('validates, and is one protocol code with one group, serve, at risk 6', () => {
    const result = validateModule(module)
    expect(result.ok ? [] : result.errors).toEqual([])
    expect(module.kind).toBe('protocol')
    expect(Object.keys(module.groups)).toEqual(['serve'])
    expect(module.groups.serve).toMatchObject({ section: 'protocol', risk: 6 })
    expect(effectiveRisk(module.groups.serve!.risk, module.groups.serve!.section)).toBe(6)
  })

  it('has canonical, mount and read in the one group, with the deadlines and effects the design gives them', () => {
    expect(createOfficialRegistry().functionsFor('PROTOCOL_0_1')).toEqual(['canonical', 'mount', 'read'])
    expect([canonical, mount, read].map((fn) => [fn.group, fn.deadlineMs, fn.effect])).toEqual([
      ['serve', 5000, 'none'], ['serve', 30000, 'network'], ['serve', 30000, 'network']
    ])
  })

  it('is called by the browser alone: no page and no other integration reaches it', () => {
    const registry = createOfficialRegistry()
    expect(registry.isBrowserOnly('PROTOCOL_0_1')).toBe(true)
    expect(registry.isCoreAnswered('PROTOCOL_0_1')).toBe(false)
  })
})

describe('PROTOCOL_0_1 arguments', () => {
  it('bounds the scheme at 31 characters and the name at 253 in canonical and mount', () => {
    expect(accepts(canonical, [string(31), string(253)])).toBe(true)
    expect(accepts(canonical, [string(32), 'x'])).toBe(false)
    expect(accepts(canonical, ['x', string(254)])).toBe(false)
    expect(accepts(mount, [string(31), string(253), string(64)])).toBe(true)
    expect(accepts(mount, ['x', 'y', string(65)])).toBe(false)
    expect(accepts(mount, [string(32), 'y', 'k'])).toBe(false)
  })

  it('bounds the mount id, the path and the query of a read, and takes no other argument', () => {
    expect(accepts(read, [string(64), string(1024), string(2048), 0, 1])).toBe(true)
    expect(accepts(read, [string(65), '/', '', 0, 1])).toBe(false)
    expect(accepts(read, ['m', string(1025), '', 0, 1])).toBe(false)
    expect(accepts(read, ['m', '/', string(2049), 0, 1])).toBe(false)
    expect(accepts(read, ['m', '/', '', 0])).toBe(false)
    expect(accepts(read, ['m', '/', '', 0, 1, 2])).toBe(false)
  })

  it('takes a form of list or stat as a last argument that a read may leave out, and no other', () => {
    expect(accepts(read, ['m', '/', '', 0, 0, 'list'])).toBe(true)
    expect(accepts(read, ['m', '/', '', 0, 0, 'stat'])).toBe(true)
    expect(accepts(read, ['m', '/', '', 0, 0, undefined])).toBe(true)
    expect(accepts(read, ['m', '/', '', 0, 0, 'bytes'])).toBe(false)
    expect(accepts(read, ['m', '/', '', 0, 0, 'list', 'x'])).toBe(false)
  })

  it('bounds the offset at half a gibibyte and the length at one mebibyte, both whole and not negative', () => {
    expect(accepts(read, ['m', '/', '', 536_870_912, 1_048_576])).toBe(true)
    expect(accepts(read, ['m', '/', '', 536_870_913, 1])).toBe(false)
    expect(accepts(read, ['m', '/', '', -1, 1])).toBe(false)
    expect(accepts(read, ['m', '/', '', 0, 1_048_577])).toBe(false)
    expect(accepts(read, ['m', '/', '', 0, -1])).toBe(false)
    expect(accepts(read, ['m', '/', '', 0.5, 1])).toBe(false)
  })
})

describe('PROTOCOL_0_1 answers', () => {
  it('has canonical answer a name or a refusal, each at its bound', () => {
    expect(answers(canonical, { name: string(253), refusal: null })).toBe(true)
    expect(answers(canonical, { name: null, refusal: string(140) })).toBe(true)
    expect(answers(canonical, { name: string(254), refusal: null })).toBe(false)
    expect(answers(canonical, { name: null, refusal: string(141) })).toBe(false)
    expect(answers(canonical, { name: 'x' })).toBe(false)
    expect(answers(canonical, { name: 'x', refusal: null, extra: 1 })).toBe(false)
  })

  it('has mount answer a mount id with what it vouches for, or one of five problems, unverifiable for bytes that fail their check', () => {
    expect(answers(mount, { mountId: string(64), identity: string(128), problem: null, detail: null })).toBe(true)
    expect(answers(mount, { mountId: null, identity: null, problem: 'not-found', detail: string(140) })).toBe(true)
    for (const problem of ['unavailable', 'unsupported', 'refused', 'unverifiable']) expect(answers(mount, { mountId: null, identity: null, problem, detail: null })).toBe(true)
    expect(answers(mount, { mountId: null, identity: null, problem: 'gone', detail: null })).toBe(false)
    expect(answers(mount, { mountId: string(65), identity: null, problem: null, detail: null })).toBe(false)
    expect(answers(mount, { mountId: 'm', identity: string(129), problem: null, detail: null })).toBe(false)
  })

  it('has read answer a status, at most 32 headers, a size, at most 1 MiB of bytes and whether they end the body', () => {
    const page = { status: 200, headers: [{ name: 'content-type', value: 'text/html' }], size: 5, bytes: new Uint8Array(5), end: true }
    expect(answers(read, page)).toBe(true)
    expect(answers(read, { ...page, status: 99 })).toBe(false)
    expect(answers(read, { ...page, status: 600 })).toBe(false)
    expect(answers(read, { ...page, size: null })).toBe(true)
    expect(answers(read, { ...page, headers: Array.from({ length: 32 }, () => ({ name: 'a', value: 'b' })) })).toBe(true)
    expect(answers(read, { ...page, headers: Array.from({ length: 33 }, () => ({ name: 'a', value: 'b' })) })).toBe(false)
    expect(answers(read, { ...page, headers: [{ name: string(65), value: 'b' }] })).toBe(false)
    expect(answers(read, { ...page, bytes: new Uint8Array(1_048_577) })).toBe(false)
    expect(answers(read, { ...page, end: 'yes' })).toBe(false)
  })

  it('has read answer as it did before the form: none of the four fields it gained is needed', () => {
    const page = { status: 200, headers: [], size: 5, bytes: new Uint8Array(5), end: true }
    expect(answers(read, page)).toBe(true)
    expect(answers(read, { ...page, listing: true })).toBe(true)
    expect(answers(read, { ...page, listing: 'yes' })).toBe(false)
  })

  it('has read answer a form of stat with the kind and size of the path, and of list with at most 1000 entries each with a name, a kind and a size', () => {
    const bare = { status: 200, headers: [], size: null, bytes: new Uint8Array(0), end: true }
    expect(answers(read, { ...bare, entry: { kind: 'folder', size: 9007199254740991 } })).toBe(true)
    expect(answers(read, { ...bare, entry: { kind: 'link', size: 1 } })).toBe(false)
    expect(answers(read, { ...bare, entry: { kind: 'file', size: -1 } })).toBe(false)
    const entry = { name: string(1024), kind: 'other', size: 0 }
    expect(answers(read, { ...bare, entry: { kind: 'folder', entries: Array.from({ length: 1000 }, () => entry), more: true } })).toBe(true)
    expect(answers(read, { ...bare, entry: { kind: 'folder', entries: Array.from({ length: 1001 }, () => entry), more: true } })).toBe(false)
    expect(answers(read, { ...bare, entry: { kind: 'folder', entries: [{ ...entry, name: string(1025) }], more: false } })).toBe(false)
    expect(answers(read, { ...bare, entry: { kind: 'folder', entries: [{ ...entry, kind: 'symlink' }], more: false } })).toBe(false)
    expect(answers(read, { ...bare, entry: { kind: 'folder', entries: [{ name: 'a', kind: 'file' }], more: false } })).toBe(false)
    expect(answers(read, { ...bare, entry: { kind: 'file', extra: 1 } })).toBe(false)
  })

  it('has read answer unverifiable, with at most 140 characters of detail, and no other problem', () => {
    const bare = { status: 502, headers: [], size: null, bytes: new Uint8Array(0), end: true }
    expect(answers(read, { ...bare, problem: 'unverifiable' })).toBe(true)
    expect(answers(read, { ...bare, problem: 'unverifiable', detail: string(140) })).toBe(true)
    expect(answers(read, { ...bare, problem: 'unverifiable', detail: string(141) })).toBe(false)
    expect(answers(read, { ...bare, problem: 'refused' })).toBe(false)
  })
})

/** What a provider that serves `fixproto` and nothing else answers, so a scheme it does not serve and a mount it never minted are refused. */
const serving: ConformanceInvoke = async (fn, args) => {
  if (args[0] !== 'fixproto' && fn !== 'read') throw new Coded('invalid')
  if (fn === 'read') throw new Coded('invalid')
  if (fn === 'canonical') return { name: String(args[1]).toLowerCase(), refusal: null }
  return { mountId: 'm1', identity: null, problem: null, detail: null }
}

describe('the vectors of PROTOCOL_0_1', () => {
  it('are six, none live, and all expect a refusal as invalid', () => {
    const vectors = module.behaviour.vectors
    expect(vectors).toHaveLength(6)
    for (const vector of vectors) {
      expect(vector.live).toBeUndefined()
      expect(vector.expect).toEqual({ kind: 'error', code: 'invalid' })
    }
  })

  it('pass a provider that serves its own scheme and refuses what it does not serve', async () => {
    expect(await runConformance(module, serving)).toEqual({ passed: 6, answered: 0, ran: 6, skipped: 0, failed: [] })
  })

  it('turn away a provider that answers a scheme it does not serve', async () => {
    const lax: ConformanceInvoke = async (fn, args) => fn === 'canonical' ? { name: String(args[1]), refusal: null } : await serving(fn, args)
    const report = await runConformance(module, lax)
    expect(report.failed.map((failure) => failure.fn)).toEqual(['canonical'])
  })

  it('turn away a provider that opens a mount for an unserved scheme, and one that reads a mount it never minted, plainly or for a form; the two read vectors that break the shape never reach it', async () => {
    const mounts: ConformanceInvoke = async (fn, args) => fn === 'mount' ? { mountId: 'm1', identity: null, problem: null, detail: null } : await serving(fn, args)
    expect((await runConformance(module, mounts)).failed.map((failure) => failure.fn)).toEqual(['mount'])
    const reads: ConformanceInvoke = async (fn, args) => fn === 'read' ? { status: 200, headers: [], size: 0, bytes: new Uint8Array(0), end: true } : await serving(fn, args)
    expect((await runConformance(module, reads)).failed.map((failure) => failure.fn)).toEqual(['read', 'read'])
  })

  it('are passed by a provider that refuses everything as invalid: they prove what it refuses, not that it serves', async () => {
    const refusing: ConformanceInvoke = async () => { throw new Coded('invalid') }
    expect((await runConformance(module, refusing)).failed).toEqual([])
  })
})
