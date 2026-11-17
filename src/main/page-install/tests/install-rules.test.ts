import { describe, expect, it } from 'vitest'
import { MAX_DISMISSALS, createInstallRules } from '../install-rules.js'

const A = 'https://a.example'
const B = 'https://b.example'

describe('one sheet in a tab', () => {
  it('turns a second ask in the same tab away while the first is open, and allows another once it ended', () => {
    const rules = createInstallRules()
    const tab = {}
    const first = rules.begin(tab, A)
    expect(first.ok).toBe(true)
    expect(rules.begin(tab, A)).toEqual({ ok: false, reason: 'busy' })
    expect(rules.begin(tab, B)).toEqual({ ok: false, reason: 'busy' })
    if (first.ok) first.end(false)
    expect(rules.begin(tab, A).ok).toBe(true)
  })

  it('lets another tab ask at the same time', () => {
    const rules = createInstallRules()
    expect(rules.begin({}, A).ok).toBe(true)
    expect(rules.begin({}, A).ok).toBe(true)
  })

  it('counts an ask that ended twice once', () => {
    const rules = createInstallRules()
    const tab = {}
    const first = rules.begin(tab, A)
    if (!first.ok) throw new Error('refused')
    first.end(true)
    first.end(true)
    first.end(true)
    expect(rules.begin(tab, A).ok).toBe(true)
  })
})

describe('an origin the person turned away', () => {
  const dismiss = (rules: ReturnType<typeof createInstallRules>, origin: string, times: number): void => {
    for (let i = 0; i < times; i++) {
      const started = rules.begin({}, origin)
      if (!started.ok) throw new Error(`refused at ${String(i)}`)
      started.end(true)
    }
  }

  it('is answered silently after three dismissals, whatever tab it asks from', () => {
    const rules = createInstallRules()
    dismiss(rules, A, MAX_DISMISSALS - 1)
    expect(rules.begin({}, A).ok).toBe(true)
    dismiss(rules, A, 1)
    expect(rules.begin({}, A)).toEqual({ ok: false, reason: 'silenced' })
    expect(rules.begin({}, A)).toEqual({ ok: false, reason: 'silenced' })
  })

  it('is the only origin silenced', () => {
    const rules = createInstallRules()
    dismiss(rules, A, MAX_DISMISSALS)
    expect(rules.begin({}, B).ok).toBe(true)
  })

  it('is not counted for an ask that ended without the person turning it away', () => {
    const rules = createInstallRules()
    for (let i = 0; i < MAX_DISMISSALS * 2; i++) {
      const started = rules.begin({}, A)
      if (!started.ok) throw new Error('refused')
      started.end(false)
    }
    expect(rules.begin({}, A).ok).toBe(true)
  })

  it('is silenced in every tab, not only the one the dismissals came from', () => {
    const rules = createInstallRules()
    dismiss(rules, A, MAX_DISMISSALS)
    const fresh = {}
    expect(rules.begin(fresh, A)).toEqual({ ok: false, reason: 'silenced' })
  })

  it('keeps counting each site up to the many it remembers', () => {
    const rules = createInstallRules()
    for (let i = 0; i < 1500; i++) dismiss(rules, `https://o${String(i)}.example`, 1)
    dismiss(rules, A, MAX_DISMISSALS)
    expect(rules.begin({}, A).ok).toBe(false)
  })

  it('counts the subdomains of one registrable domain as one asker, so a new subdomain does not start the count again', () => {
    const rules = createInstallRules()
    dismiss(rules, 'https://a.shop.example', 1)
    dismiss(rules, 'https://b.shop.example', 1)
    dismiss(rules, 'https://shop.example', 1)
    expect(rules.begin({}, 'https://c.shop.example')).toEqual({ ok: false, reason: 'silenced' })
    expect(rules.begin({}, 'https://other.example').ok).toBe(true)
  })

  it('counts an origin with no registrable domain by itself, as a page of one machine says nothing of the others', () => {
    const rules = createInstallRules()
    dismiss(rules, 'http://localhost:3000', MAX_DISMISSALS)
    expect(rules.begin({}, 'http://localhost:3000')).toEqual({ ok: false, reason: 'silenced' })
    for (const other of ['http://localhost:4000', 'http://127.0.0.1:3000', 'http://127.0.0.1:4000']) expect(rules.begin({}, other).ok, other).toBe(true)
  })
})
