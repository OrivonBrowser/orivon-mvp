import { describe, expect, it, vi } from 'vitest'
import { MAX_LEDGER_AGE_MS, MAX_LEDGER_ENTRIES, MAX_LEDGER_FIELD, createCallLedger, destinationOf, ledgerAgeBound, sanitize, siteOutcomes, usageSince } from '../call-ledger.js'
import type { LedgerEntry, LedgerStorage } from '../call-ledger.js'

const NOW = 1_800_000_000_000
const entry = (over: Partial<LedgerEntry> = {}): LedgerEntry => ({ at: NOW, caller: 'https://bisq.eth', provider: 'conn-1', model: 'gpt-x', destination: 'https://api.example.test', inputTokens: 12, outputTokens: 3, outcome: 'end', ...over })

function memory (initial: unknown = undefined): LedgerStorage & { saved: LedgerEntry[][] } {
  const saved: LedgerEntry[][] = []
  return { saved, load: () => initial, save: (entries) => { saved.push([...entries]) } }
}

describe('what an entry holds', () => {
  it('keeps the known fields and drops anything else a caller hands in, such as content', () => {
    const ledger = createCallLedger({ now: () => NOW })
    ledger.record({ ...entry(), content: 'the person\'s message', prompt: 'x', apiKey: 'sk-123' } as LedgerEntry)
    const [kept] = ledger.entries()
    expect(Object.keys(kept as object).sort()).toEqual(['at', 'caller', 'destination', 'inputTokens', 'model', 'outcome', 'outputTokens', 'provider'])
    expect(JSON.stringify(ledger.entries())).not.toMatch(/message|sk-123/)
  })

  it('records the origin of an address and never its path or query', () => {
    expect(destinationOf('https://api.example.test/v1/chat/completions?key=abc')).toBe('https://api.example.test')
    expect(destinationOf('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434')
    expect(destinationOf('ftp://x.test')).toBeUndefined()
    expect(destinationOf('not an address')).toBeUndefined()
    expect(sanitize({ ...entry(), destination: 'https://u:p@api.example.test/path?q=1' })?.destination).toBe('https://api.example.test')
  })

  it('cuts a long text field and refuses an entry that lacks a field or has an outcome of no kind', () => {
    expect(sanitize(entry({ model: 'm'.repeat(1000) }))?.model).toHaveLength(MAX_LEDGER_FIELD)
    expect(sanitize({ ...entry(), model: '' })).toBeUndefined()
    expect(sanitize({ ...entry(), outcome: 'whatever' })).toBeUndefined()
    expect(sanitize({ ...entry(), destination: 'nowhere' })).toBeUndefined()
    expect(sanitize(null)).toBeUndefined()
  })

  it.each(['end', 'tool', 'length', 'refused', 'cancelled', 'auth', 'usage-limit', 'rate-limit', 'too-large', 'model-unavailable', 'timeout', 'connection', 'rejected', 'invalid'])('accepts the outcome %s', (outcome) => {
    expect(sanitize({ ...entry(), outcome })?.outcome).toBe(outcome)
  })

  it('counts tokens as whole non-negative numbers', () => {
    expect(sanitize({ ...entry(), inputTokens: -5, outputTokens: 2.6 })).toMatchObject({ inputTokens: 0, outputTokens: 3 })
  })

  it('keeps how many turns of thinking a call gave back as a whole number above zero, and no field at all for none', () => {
    expect(sanitize({ ...entry(), thinkingGiven: 3 })).toMatchObject({ thinkingGiven: 3 })
    expect(sanitize({ ...entry(), thinkingGiven: 2.6 })).toMatchObject({ thinkingGiven: 3 })
    for (const none of [0, -4, Number.NaN, 'many', undefined, null]) expect(sanitize({ ...entry(), thinkingGiven: none })).not.toHaveProperty('thinkingGiven')
    const ledger = createCallLedger({ now: () => NOW })
    ledger.record({ ...entry({ thinkingGiven: 5 }), thinking: 'what the model weighed' } as LedgerEntry)
    expect(ledger.entries()[0]).toMatchObject({ thinkingGiven: 5 })
    expect(JSON.stringify(ledger.entries())).not.toContain('weighed')
  })
})

describe('how long and how much it keeps', () => {
  it('drops the oldest entries past the bound', () => {
    const ledger = createCallLedger({ now: () => NOW })
    for (let index = 0; index < MAX_LEDGER_ENTRIES + 25; index++) ledger.record(entry({ at: NOW - 1000 + index, inputTokens: index }))
    const kept = ledger.entries()
    expect(kept).toHaveLength(MAX_LEDGER_ENTRIES)
    expect(kept[0]?.inputTokens).toBe(25)
  })

  it('drops an entry past the age bound, when it is read and when the file is loaded', () => {
    let clock = NOW
    const old = entry({ at: NOW - MAX_LEDGER_AGE_MS - 1, outcome: 'timeout' })
    const ledger = createCallLedger({ now: () => clock, storage: memory([old, entry()]) })
    expect(ledger.entries()).toEqual([entry()])
    clock = NOW + MAX_LEDGER_AGE_MS + 1
    expect(ledger.entries()).toEqual([])
  })

  it('reads a damaged file as an empty one', () => {
    expect(createCallLedger({ now: () => NOW, storage: memory('garbage') }).entries()).toEqual([])
    expect(createCallLedger({ now: () => NOW, storage: memory([1, null, { at: 'x' }, entry()]) }).entries()).toEqual([entry()])
    const throwing: LedgerStorage = { load: () => { throw new Error('unreadable') }, save: () => {} }
    expect(createCallLedger({ now: () => NOW, storage: throwing }).entries()).toEqual([])
  })
})

const DAY = 24 * 60 * 60 * 1000

describe('the history\'s retention shortens how long calls are kept, and never lengthens it', () => {
  it.each([
    ['7', 7 * DAY],
    ['30', 30 * DAY],
    ['90', MAX_LEDGER_AGE_MS],
    ['forever', MAX_LEDGER_AGE_MS],
    ['something else', MAX_LEDGER_AGE_MS]
  ])('the retention %s keeps a call for %d ms at most', (setting, bound) => {
    expect(ledgerAgeBound(setting)).toBe(bound)
    const ledger = createCallLedger({ now: () => NOW, maxAgeMs: () => ledgerAgeBound(setting), storage: memory([entry({ at: NOW - bound - 1, outcome: 'timeout' }), entry({ at: NOW - bound })]) })
    expect(ledger.entries()).toEqual([entry({ at: NOW - bound })])
  })

  it('prunes what the new bound leaves out when the choice changes, saves the rest and tells the listeners', () => {
    let setting = '90'
    const storage = memory([entry({ at: NOW - 20 * DAY, inputTokens: 1 }), entry({ at: NOW - 2 * DAY, inputTokens: 2 })])
    const ledger = createCallLedger({ now: () => NOW, maxAgeMs: () => ledgerAgeBound(setting), storage })
    expect(ledger.entries()).toHaveLength(2)
    const told = vi.fn()
    ledger.onChange(told)
    setting = '7'
    ledger.retentionChanged()
    expect(ledger.entries().map((each) => each.inputTokens)).toEqual([2])
    expect(storage.saved.at(-1)?.map((each) => each.inputTokens)).toEqual([2])
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('does not bring back a call a shorter retention dropped when the choice is lengthened again', () => {
    let setting = '7'
    const ledger = createCallLedger({ now: () => NOW, maxAgeMs: () => ledgerAgeBound(setting), storage: memory([entry({ at: NOW - 20 * DAY })]) })
    expect(ledger.entries()).toEqual([])
    setting = 'forever'
    ledger.retentionChanged()
    expect(ledger.entries()).toEqual([])
  })

  it('says nothing and saves nothing when the choice changes and no call is past the bound', () => {
    const storage = memory([entry({ at: NOW - DAY })])
    const ledger = createCallLedger({ now: () => NOW, maxAgeMs: () => ledgerAgeBound('7'), storage })
    const told = vi.fn()
    ledger.onChange(told)
    ledger.retentionChanged()
    expect(told).not.toHaveBeenCalled()
    expect(storage.saved).toEqual([])
  })

  it('keeps the thirty days when no bound is given', () => {
    const ledger = createCallLedger({ now: () => NOW, storage: memory([entry({ at: NOW - 29 * DAY }), entry({ at: NOW - 31 * DAY })]) })
    expect(ledger.entries()).toHaveLength(1)
  })
})

describe('per profile and none in a private session', () => {
  it('saves to the profile\'s storage after each entry', () => {
    const storage = memory()
    createCallLedger({ now: () => NOW, storage }).record(entry())
    expect(storage.saved).toEqual([[entry()]])
  })

  it('records nothing, and reads nothing from the profile, in a private session', () => {
    const storage = memory([entry({ model: 'from-the-profile' })])
    const ledger = createCallLedger({ now: () => NOW, storage, privateSession: true })
    ledger.record(entry())
    expect(ledger.entries()).toEqual([])
    expect(storage.saved).toEqual([])
  })

  it('forgets the entries of a removed connection and all of them on request', () => {
    const storage = memory()
    const ledger = createCallLedger({ now: () => NOW, storage })
    ledger.record(entry({ provider: 'a' }))
    ledger.record(entry({ provider: 'b' }))
    ledger.forget('a')
    expect(ledger.entries().map((each) => each.provider)).toEqual(['b'])
    ledger.clear()
    expect(ledger.entries()).toEqual([])
    expect(storage.saved.at(-1)).toEqual([])
  })

  it('goes on when the profile\'s storage cannot be written', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ledger = createCallLedger({ now: () => NOW, storage: { load: () => [], save: () => { throw new Error('disk full') } } })
    ledger.record(entry())
    expect(ledger.entries()).toHaveLength(1)
    spy.mockRestore()
  })
})

describe('forgetting with the history and with a site\'s data', () => {
  const at = (minutes: number): number => NOW - minutes * 60_000

  it('forgets the calls made within a span of time, bounds included, and keeps the others', () => {
    const storage = memory()
    const ledger = createCallLedger({ now: () => NOW, storage })
    for (const minutes of [180, 90, 60, 30, 0]) ledger.record(entry({ at: at(minutes), model: `m${String(minutes)}` }))
    ledger.forgetBetween(at(60), NOW)
    expect(ledger.entries().map((each) => each.model)).toEqual(['m180', 'm90'])
    expect(storage.saved.at(-1)?.map((each) => each.model)).toEqual(['m180', 'm90'])
  })

  it('forgets every call for the span of all history', () => {
    const ledger = createCallLedger({ now: () => NOW })
    ledger.record(entry({ at: at(500) }))
    ledger.record(entry({ at: NOW }))
    ledger.forgetBetween(-Infinity, Infinity)
    expect(ledger.entries()).toEqual([])
  })

  it('forgets the calls of one site, whether the site asked or an integration it offers did, and no other site\'s', () => {
    const storage = memory()
    const ledger = createCallLedger({ now: () => NOW, storage })
    ledger.record(entry({ caller: 'https://bisq.eth', model: 'site' }))
    ledger.record(entry({ caller: 'integration:https://bisq.eth#agent', model: 'integration' }))
    ledger.record(entry({ caller: 'https://sub.bisq.eth', model: 'subdomain' }))
    ledger.record(entry({ caller: 'https://bisq.eth.evil.test', model: 'lookalike' }))
    ledger.record(entry({ caller: 'integration:https://other.eth#agent', model: 'other' }))
    ledger.record(entry({ caller: 'internal:browser', model: 'browser' }))
    ledger.forgetSite('https://bisq.eth')
    expect(ledger.entries().map((each) => each.model)).toEqual(['subdomain', 'lookalike', 'other', 'browser'])
    expect(storage.saved.at(-1)?.map((each) => each.model)).toEqual(['subdomain', 'lookalike', 'other', 'browser'])
  })

  it('forgets nothing for an origin that is not a site\'s, such as a browser caller\'s name', () => {
    const ledger = createCallLedger({ now: () => NOW })
    ledger.record(entry({ caller: 'internal:browser' }))
    ledger.forgetSite('internal:browser')
    ledger.forgetSite('not an origin')
    expect(ledger.entries()).toHaveLength(1)
  })

  it('saves nothing in a private session, where nothing is kept', () => {
    const storage = memory()
    const ledger = createCallLedger({ now: () => NOW, storage, privateSession: true })
    ledger.forgetBetween(-Infinity, Infinity)
    ledger.forgetSite('https://bisq.eth')
    expect(storage.saved).toEqual([])
  })
})

describe('what each connection answered since a time', () => {
  it('counts the calls and the tokens of each connection from the time on, and none before it', () => {
    const entries = [
      entry({ at: NOW - 1000, provider: 'a', inputTokens: 5, outputTokens: 1 }),
      entry({ at: NOW, provider: 'a', inputTokens: 10, outputTokens: 2 }),
      entry({ at: NOW + 1, provider: 'b', inputTokens: 7, outputTokens: 0, outcome: 'auth' }),
      entry({ at: NOW + 2, provider: 'a', inputTokens: 1, outputTokens: 4 })
    ]
    const usage = usageSince(entries, NOW)
    expect(usage.get('a')).toEqual({ calls: 2, inputTokens: 11, outputTokens: 6 })
    expect(usage.get('b')).toEqual({ calls: 1, inputTokens: 7, outputTokens: 0 })
    expect(usage.get('c')).toBeUndefined()
    expect(usageSince(entries, NOW + 10).size).toBe(0)
  })

  it('holds counts alone, so a caller\'s name and a model\'s never reach a page', () => {
    const [usage] = [...usageSince([entry()], 0).values()]
    expect(Object.keys(usage ?? {})).toEqual(['calls', 'inputTokens', 'outputTokens'])
  })
})

describe('telling a listener the record changed', () => {
  it('tells it after a call is recorded and after each way of forgetting, and not after it is removed', () => {
    const ledger = createCallLedger({ now: () => NOW })
    const told = vi.fn()
    const remove = ledger.onChange(told)
    ledger.record(entry())
    ledger.forget('conn-1')
    ledger.forgetBetween(0, NOW)
    ledger.forgetSite('https://bisq.eth')
    ledger.clear()
    expect(told).toHaveBeenCalledTimes(5)
    remove()
    ledger.record(entry())
    expect(told).toHaveBeenCalledTimes(5)
  })

  it('tells nothing of a call it refused, and goes on when a listener throws', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const ledger = createCallLedger({ now: () => NOW })
    const after = vi.fn()
    ledger.onChange(() => { throw new Error('listener failed') })
    ledger.onChange(after)
    ledger.record({ ...entry(), outcome: 'nonsense' as never })
    expect(after).not.toHaveBeenCalled()
    ledger.record(entry())
    expect(after).toHaveBeenCalledTimes(1)
    expect(ledger.entries()).toHaveLength(1)
  })
})

describe('the calls of sites', () => {
  it('counts by how each ended the calls of a site and of an extension, and not those of an integration, the browser or an unknown caller', () => {
    const extension = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
    const entries = [
      entry(), entry(), entry({ outcome: 'usage-limit' }), entry({ caller: extension, outcome: 'end' }),
      entry({ caller: 'integration:https://bisq.eth#assistant' }), entry({ caller: 'internal:browser' }), entry({ caller: 'unknown' })
    ]
    expect(siteOutcomes(entries)).toEqual({ end: 3, 'usage-limit': 1 })
    expect(siteOutcomes([])).toEqual({})
  })
})
