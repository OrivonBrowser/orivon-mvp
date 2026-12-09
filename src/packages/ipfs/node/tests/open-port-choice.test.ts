import { describe, expect, it } from 'vitest'
import { OFFER_VALUES } from '../../../../integrations/host-offer-wire.js'
import { ROUTER_PORT_VALUE } from '../../router-port-offer.js'
import { ROUTER_CHOICE_KEY, createOpenPortChoice } from '../open-port-choice.js'
import type { ChoiceStorage } from '../open-port-choice.js'

function storage (): ChoiceStorage & { readonly kept: Map<string, string> } {
  const kept = new Map<string, string>()
  return { kept, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value) } }
}
const lend = (text: string | undefined, asked: string[] = []) => async (path: string) => {
  asked.push(path)
  return { status: 200, json: async () => ({ values: text === undefined ? {} : { [ROUTER_PORT_VALUE]: text } }) } as unknown as Response
}

describe('the earlier choice of opening a port, carried once', () => {
  it('is off until a choice was read', () => {
    expect(createOpenPortChoice({ ask: lend('on'), storage: storage() }).on()).toBe(false)
  })

  it('keeps what the browser lent at the first start, and reads no more', async () => {
    const kept = storage()
    const asked: string[] = []
    const first = createOpenPortChoice({ ask: lend('off', asked), storage: kept })
    await first.take()
    expect(first.on()).toBe(false)
    expect(kept.kept.get(ROUTER_CHOICE_KEY)).toBe('off')
    const later = createOpenPortChoice({ ask: lend('on', asked), storage: kept })
    await later.take()
    expect(later.on()).toBe(false)
    expect(asked).toEqual([OFFER_VALUES])
  })

  it('carries an on choice', async () => {
    const kept = storage()
    const choice = createOpenPortChoice({ ask: lend('on'), storage: kept })
    await choice.take()
    expect(choice.on()).toBe(true)
    expect(kept.kept.get(ROUTER_CHOICE_KEY)).toBe('on')
  })

  it.each([undefined, 'maybe'])('is off for this start and keeps nothing when the browser lent %j', async (text) => {
    const kept = storage()
    const lines: string[] = []
    const choice = createOpenPortChoice({ ask: lend(text), storage: kept, log: (line) => lines.push(line) })
    await choice.take()
    expect(choice.on()).toBe(false)
    expect(kept.kept.size).toBe(0)
    expect(lines).toHaveLength(1)
  })

  it('is off when the values cannot be asked', async () => {
    const choice = createOpenPortChoice({ ask: async () => { throw new Error('no network') }, storage: storage() })
    await choice.take()
    expect(choice.on()).toBe(false)
  })
})

describe('an earlier "off" carried as a withdrawal of the router grant', () => {
  it('is owed to the browser from the first start that read it, and asks nothing until the browser took it', async () => {
    const choice = createOpenPortChoice({ ask: lend('off'), storage: storage() })
    expect(choice.pending()).toBe(false)
    await choice.take()
    expect(choice.pending()).toBe(true)
    expect(choice.on()).toBe(false)
  })

  it('is kept as carried once delivered, and from then on only the grant says', async () => {
    const kept = storage()
    const first = createOpenPortChoice({ ask: lend('off'), storage: kept })
    await first.take()
    first.delivered()
    expect(first.pending()).toBe(false)
    expect(first.on()).toBe(true)
    expect(kept.kept.get(ROUTER_CHOICE_KEY)).toBe('on')
    const later = createOpenPortChoice({ ask: lend('off'), storage: kept })
    await later.take()
    expect(later.pending()).toBe(false)
    expect(later.on()).toBe(true)
  })

  it('is still owed at the next start when the browser was not told before the page ended', async () => {
    const kept = storage()
    await createOpenPortChoice({ ask: lend('off'), storage: kept }).take()
    const next = createOpenPortChoice({ ask: lend('on'), storage: kept })
    await next.take()
    expect(next.pending()).toBe(true)
    expect(next.on()).toBe(false)
  })

  it('is owed nothing for an on choice or for one that could not be read, and a delivery then changes nothing', async () => {
    const on = createOpenPortChoice({ ask: lend('on'), storage: storage() })
    await on.take()
    on.delivered()
    expect(on.pending()).toBe(false)
    expect(on.on()).toBe(true)
    const unread = createOpenPortChoice({ ask: lend(undefined), storage: storage() })
    await unread.take()
    unread.delivered()
    expect(unread.pending()).toBe(false)
    expect(unread.on()).toBe(false)
  })

  it('stays owed and off when the storage cannot keep it as carried', async () => {
    const kept = storage()
    const choice = createOpenPortChoice({ ask: lend('off'), storage: { ...kept, setItem: (key, value) => { if (value === 'on') throw new Error('full'); kept.setItem(key, value) } } })
    await choice.take()
    choice.delivered()
    expect(choice.pending()).toBe(true)
    expect(choice.on()).toBe(false)
  })
})
