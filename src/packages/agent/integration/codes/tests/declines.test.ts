import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../../../standards/official/index.js'
import { DECLINES, isDeclined } from '../declines.js'
import { TOOL_CODES } from '../uses.js'

/** The words an official module uses, in an enum of its result, for a question the person answered no (or did not answer yes) to. */
const NO_WORDS = ['declined', 'dismissed']

const moduleOf = (code: string) => OFFICIAL_MODULES.find((module) => module.code === code)

/** Each `code function field value` of the results of the official modules the agent has tools for whose enum holds one of `words`: a code it cannot call never hands it an answer to read. */
function holding (words: readonly string[]): string[] {
  const found: string[] = []
  for (const module of OFFICIAL_MODULES.filter((candidate) => TOOL_CODES.includes(candidate.code))) {
    for (const [fn, spec] of Object.entries(module.functions)) {
      if (spec.result.kind !== 'object') continue
      for (const [field, shape] of Object.entries(spec.result.fields)) {
        if (shape.kind === 'enum') found.push(...shape.values.filter((value) => words.includes(value)).map((value) => `${module.code} ${fn} ${field} ${value}`))
      }
    }
  }
  return found.sort()
}

describe('the answers that are the person\'s no', () => {
  it('are each a field and a value the module of the code defines, for a function of that code', () => {
    expect(DECLINES.length).toBeGreaterThan(0)
    for (const entry of DECLINES) {
      const module = moduleOf(entry.code)
      expect(module, entry.code).toBeDefined()
      const spec = module?.functions[entry.fn]
      expect(spec, `${entry.code} ${entry.fn}`).toBeDefined()
      const result = spec?.result
      expect(result?.kind, `${entry.code} ${entry.fn} answers a record`).toBe('object')
      const field = result?.kind === 'object' ? result.fields[entry.field] : undefined
      expect(field?.kind, `${entry.code} ${entry.fn} ${entry.field}`).toBe('enum')
      expect(field?.kind === 'enum' ? field.values : [], `${entry.code} ${entry.fn} ${entry.field}`).toContain(entry.value)
    }
  })

  it('hold every result value of an official code that is declined or dismissed, so a module cannot gain one the agent reads as done', () => {
    const listed = DECLINES.filter((entry) => NO_WORDS.includes(entry.value)).map((entry) => `${entry.code} ${entry.fn} ${entry.field} ${entry.value}`).sort()
    expect(holding(NO_WORDS)).toEqual(listed)
  })

  it('are exactly these, so a change to the table is a change to this list', () => {
    expect(DECLINES.map((entry) => `${entry.code} ${entry.fn} ${entry.field}=${entry.value}`)).toEqual([
      'IPFS_0_2 provide verdict=declined', 'IPFS_0_2 provide verdict=dismissed', 'IPFS_0_2 provide verdict=exclude', 'IPFS_0_2 provide verdict=ask-agent',
      'IPFS_0_2 namePublish verdict=declined', 'IPFS_0_2 namePublish verdict=dismissed', 'IPFS_0_2 namePublish verdict=exclude', 'IPFS_0_2 namePublish verdict=ask-agent',
      'SWARM_0_4 upload verdict=declined', 'SWARM_0_4 upload verdict=dismissed', 'SWARM_0_4 upload verdict=exclude', 'SWARM_0_4 upload verdict=ask-agent',
      'SWARM_0_4 uploadStatus verdict=declined', 'SWARM_0_4 uploadStatus verdict=dismissed', 'SWARM_0_4 uploadStatus verdict=exclude', 'SWARM_0_4 uploadStatus verdict=ask-agent',
      'NAMES_0_2 setRecord status=declined'
    ])
  })

  it('are all of codes the agent has tools for', () => {
    for (const entry of DECLINES) expect(TOOL_CODES, entry.code).toContain(entry.code)
  })

  it('are listed once each', () => {
    const keys = DECLINES.map((entry) => `${entry.code}\n${entry.fn}\n${entry.field}\n${entry.value}`)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('whether an answer is the person\'s no', () => {
  it('is yes for each entry of the table', () => {
    for (const entry of DECLINES) expect(isDeclined(entry.code, entry.fn, { [entry.field]: entry.value }), `${entry.code} ${entry.fn} ${entry.value}`).toBe(true)
  })

  it('is yes when the record holds more than the field, as the verdict of a check does', () => {
    expect(isDeclined('IPFS_0_2', 'provide', { verdict: 'exclude', paths: ['app-config.js'] })).toBe(true)
    expect(isDeclined('IPFS_0_2', 'provide', { verdict: 'ask-agent', kinds: ['secret'] })).toBe(true)
    expect(isDeclined('NAMES_0_2', 'setRecord', { status: 'declined', value: 'ipfs://x' })).toBe(true)
  })

  it('is no for an answer that went ahead or could not be given, in the field of a no', () => {
    for (const value of ['ok', 'unscanned', 'uploading', 'Declined', 'declined ', '']) {
      expect(isDeclined('IPFS_0_2', 'provide', { verdict: value }), value).toBe(false)
      expect(isDeclined('SWARM_0_4', 'upload', { verdict: value }), value).toBe(false)
    }
    for (const value of ['sent', 'seen', 'not-manager', 'no-resolver', 'failed']) expect(isDeclined('NAMES_0_2', 'setRecord', { status: value }), value).toBe(false)
  })

  it('is no for a value that only resembles one: another field, another function, another code', () => {
    expect(isDeclined('IPFS_0_2', 'provide', { status: 'declined' })).toBe(false)
    expect(isDeclined('IPFS_0_2', 'provide', { reason: 'declined' })).toBe(false)
    expect(isDeclined('NAMES_0_2', 'setRecord', { verdict: 'declined' })).toBe(false)
    expect(isDeclined('IPFS_0_2', 'add', { verdict: 'declined' })).toBe(false)
    expect(isDeclined('IPFS_0_2', 'get', { verdict: 'declined' })).toBe(false)
    expect(isDeclined('IPFS_0_1', 'provide', { verdict: 'declined' })).toBe(false)
    expect(isDeclined('NOTES_0_1', 'provide', { verdict: 'declined' })).toBe(false)
    expect(isDeclined('WEB_FETCH_0_1', 'fetchText', { verdict: 'declined', status: 'declined' })).toBe(false)
  })

  it('is no for a value that is not a record, or holds the field out of its own members', () => {
    for (const odd of [undefined, null, 'declined', 7, true, ['declined'], [{ verdict: 'declined' }], new Uint8Array([1])]) expect(isDeclined('IPFS_0_2', 'provide', odd)).toBe(false)
    expect(isDeclined('IPFS_0_2', 'provide', { verdict: ['declined'] })).toBe(false)
    expect(isDeclined('IPFS_0_2', 'provide', { verdict: { declined: true } })).toBe(false)
    expect(isDeclined('IPFS_0_2', 'provide', { result: { verdict: 'declined' } })).toBe(false)
    expect(isDeclined('IPFS_0_2', 'provide', Object.create({ verdict: 'declined' }))).toBe(false)
  })

  it('does not read a code or function that is a name of Object', () => {
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect(isDeclined(name, 'provide', { verdict: 'declined' })).toBe(false)
      expect(isDeclined('IPFS_0_2', name, { verdict: 'declined' })).toBe(false)
    }
  })
})
