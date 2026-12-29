import { describe, expect, it, vi } from 'vitest'
import { OFFER_DONE, OFFER_INDEX, OFFER_REPORT, OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { createPrivacy } from '../privacy.js'
import { viewOfSnapshot, reportFacts } from '../facts.js'
import { reportFactsOf } from '../../../../integrations/report-facts.js'

interface Lent { offer?: string, value?: string, notReady?: number }

function rig (stored: Record<string, string> = {}, lent: Lent = {}) {
  const held: Record<string, string> = { ...stored }
  const posts: Array<[string, unknown]> = []
  let waits = lent.notReady ?? 0
  const json = (status: number, body: unknown) => ({ ok: status === 200, status, json: async () => body })
  const privacy = createPrivacy({
    storage: { getItem: (key) => held[key] ?? null, setItem: (key, value) => { held[key] = value } },
    sleep: async () => {},
    fetch: async (input, init) => {
      if (init?.method === 'POST') { posts.push([input, JSON.parse(init.body ?? 'null')]); return json(204, null) }
      if (input === OFFER_INDEX) {
        if (waits-- > 0) return json(503, { state: 'not-ready' })
        return lent.offer === undefined ? json(404, null) : json(200, { files: [], values: { 'network.nym.privacy': lent.offer } })
      }
      expect(input).toBe(OFFER_VALUES)
      return json(200, { values: lent.value === undefined ? {} : { privacy: lent.value } })
    }
  })
  return { privacy, held, posts }
}

describe('the level of privacy in the page', () => {
  it('is balanced when the person never chose one, and tells the browser nothing', async () => {
    const test = rig()
    await test.privacy.ready()
    expect([test.privacy.value(), test.posts]).toEqual(['balanced', []])
  })

  it('takes the earlier version\'s choice once, keeps it, says it holds it and tells the browser', async () => {
    const test = rig({}, { offer: '"strongest"', notReady: 2 })
    await test.privacy.ready()
    expect(test.privacy.value()).toBe('strongest')
    expect(test.held).toEqual({ privacy: 'strongest' })
    expect(test.posts).toEqual([[OFFER_DONE, { ok: true, files: [] }], [OFFER_REPORT, { report: { privacy: 'strongest' } }]])
  })

  it('keeps its own choice over the earlier one', async () => {
    const test = rig({ privacy: 'balanced' }, { offer: '"strongest"' })
    await test.privacy.ready()
    expect(test.privacy.value()).toBe('balanced')
  })

  it('takes what the profile\'s file holds where its storage is empty, as in a private window', async () => {
    const test = rig({}, { value: 'strongest' })
    await test.privacy.ready()
    expect(test.privacy.value()).toBe('strongest')
  })

  it('reads a value that is no level as none', async () => {
    const test = rig({ privacy: 'open' }, { offer: '"weakest"', value: 'open' })
    await test.privacy.ready()
    expect(test.privacy.value()).toBe('balanced')
  })

  it('keeps and tells a choice, and says whether it changed', async () => {
    const test = rig()
    await test.privacy.ready()
    expect(test.privacy.choose('strongest')).toBe(true)
    expect(test.privacy.choose('strongest')).toBe(false)
    expect(test.held).toEqual({ privacy: 'strongest' })
    await vi.waitFor(() => { expect(test.posts.at(-1)).toEqual([OFFER_REPORT, { report: { privacy: 'strongest' } }]) })
  })
})

describe('what is said of the tunnels', () => {
  const snapshot = { connecting: 0, ready: 2, started: 3 }

  it('is within the rules of a report, and holds no words of a problem', () => {
    const facts = reportFacts({ ...snapshot, problem: 'a Nym tunnel could not come up: no gateway answered' }, 'strongest', 6)
    expect(reportFactsOf(facts)).toEqual(facts)
    expect(facts).toMatchObject({ 'tunnels.open': 2, privacy: 'strongest', problem: 'start-failed' })
  })

  it('reads the state from the tunnels', () => {
    expect(viewOfSnapshot({ connecting: 0, ready: 0, started: 0 }, 'balanced').state).toBe('idle')
    expect(viewOfSnapshot({ connecting: 1, ready: 0, started: 1 }, 'balanced').state).toBe('connecting')
    expect(viewOfSnapshot(snapshot, 'balanced').state).toBe('ready')
    expect(viewOfSnapshot({ connecting: 0, ready: 0, started: 1, problem: 'x' }, 'balanced').state).toBe('failed')
  })
})
