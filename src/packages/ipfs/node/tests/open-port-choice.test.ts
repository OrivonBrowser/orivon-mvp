import { describe, expect, it } from 'vitest'
import { EARLIER_SETTING_KEYS } from '../../node-settings-file.js'
import { ROUTER_CHOICE_KEY, ROUTER_PORT_OFF, ROUTER_PORT_ON, createOpenPortChoice } from '../open-port-choice.js'
import type { ChoiceStorage } from '../open-port-choice.js'

function storage (): ChoiceStorage & { readonly kept: Map<string, string>, refuse: () => void } {
  const kept = new Map<string, string>()
  let refusing = false
  return { kept, refuse: () => { refusing = true }, getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { if (refusing) throw new Error('full'); kept.set(key, value) } }
}
/** What the browser lends of its earlier setting: the JSON text of the value under the key the earlier version wrote. */
const lent = (value: unknown): Record<string, string> => ({ [EARLIER_SETTING_KEYS.openPort]: JSON.stringify(value) })

describe('the earlier choice of opening a port, carried once', () => {
  it('is off until a choice was read', () => {
    expect(createOpenPortChoice({ storage: storage() }).on()).toBe(false)
  })

  it('is on once read when the page holds no choice and the browser lent none: the setting was never changed', async () => {
    const kept = storage()
    const choice = createOpenPortChoice({ storage: kept })
    await choice.take()
    expect(choice.on()).toBe(true)
    expect(choice.pending()).toBe(false)
    expect(kept.kept.size).toBe(0)
  })

  it('keeps an "off" the browser lent, once, and holds it at every start after', async () => {
    const kept = storage()
    const lines: string[] = []
    const first = createOpenPortChoice({ storage: kept, log: (line) => lines.push(line) })
    expect(first.takeEarlier(lent(false))).toBe(true)
    await first.take()
    expect(first.on()).toBe(false)
    expect(kept.kept.get(ROUTER_CHOICE_KEY)).toBe(ROUTER_PORT_OFF)
    expect(lines).toHaveLength(1)
    const later = createOpenPortChoice({ storage: kept })
    expect(later.takeEarlier(lent(true))).toBe(true)
    await later.take()
    expect(later.on()).toBe(false)
  })

  it('keeps nothing for an "on" or for a text that is no switch: a default is not carried', async () => {
    for (const offered of [lent(true), { [EARLIER_SETTING_KEYS.openPort]: '"maybe"' }, { [EARLIER_SETTING_KEYS.openPort]: 'not json' }, {}]) {
      const kept = storage()
      const choice = createOpenPortChoice({ storage: kept })
      expect(choice.takeEarlier(offered)).toBe(true)
      await choice.take()
      expect(choice.on()).toBe(true)
      expect(kept.kept.size).toBe(0)
    }
  })

  it('never replaces a choice the page already holds', async () => {
    for (const held of [ROUTER_PORT_ON, ROUTER_PORT_OFF]) {
      const kept = storage()
      kept.kept.set(ROUTER_CHOICE_KEY, held)
      const choice = createOpenPortChoice({ storage: kept })
      expect(choice.takeEarlier(lent(false))).toBe(true)
      await choice.take()
      expect(kept.kept.get(ROUTER_CHOICE_KEY)).toBe(held)
      expect(choice.on()).toBe(held === ROUTER_PORT_ON)
    }
  })

  it('says it did not keep an "off" when the storage refuses it, so the browser keeps its copy', () => {
    const kept = storage()
    kept.refuse()
    expect(createOpenPortChoice({ storage: kept }).takeEarlier(lent(false))).toBe(false)
  })

  it('is off for this start when it cannot read what it kept', async () => {
    const choice = createOpenPortChoice({ storage: { getItem: () => { throw new Error('no storage') }, setItem: () => {} } })
    await choice.take()
    expect(choice.on()).toBe(false)
  })
})

describe('an earlier "off" carried as a withdrawal of the router grant', () => {
  it('is owed to the browser from the start that kept it, and asks nothing until the browser took it', async () => {
    const choice = createOpenPortChoice({ storage: storage() })
    choice.takeEarlier(lent(false))
    expect(choice.pending()).toBe(false)
    await choice.take()
    expect(choice.pending()).toBe(true)
    expect(choice.on()).toBe(false)
  })

  it('is kept as carried once delivered, and from then on only the grant says', async () => {
    const kept = storage()
    const first = createOpenPortChoice({ storage: kept })
    first.takeEarlier(lent(false))
    await first.take()
    first.delivered()
    expect(first.pending()).toBe(false)
    expect(first.on()).toBe(true)
    expect(kept.kept.get(ROUTER_CHOICE_KEY)).toBe(ROUTER_PORT_ON)
    const later = createOpenPortChoice({ storage: kept })
    await later.take()
    expect(later.pending()).toBe(false)
    expect(later.on()).toBe(true)
  })

  it('is still owed at the next start when the browser was not told before the page ended', async () => {
    const kept = storage()
    const first = createOpenPortChoice({ storage: kept })
    first.takeEarlier(lent(false))
    await first.take()
    const next = createOpenPortChoice({ storage: kept })
    await next.take()
    expect(next.pending()).toBe(true)
    expect(next.on()).toBe(false)
  })

  it('is owed nothing for an on choice, and a delivery then changes nothing', async () => {
    const on = createOpenPortChoice({ storage: storage() })
    await on.take()
    on.delivered()
    expect(on.pending()).toBe(false)
    expect(on.on()).toBe(true)
  })

  it('stays owed and off when the storage cannot keep it as carried', async () => {
    const kept = storage()
    const choice = createOpenPortChoice({ storage: { ...kept, setItem: (key, value) => { if (value === ROUTER_PORT_ON) throw new Error('full'); kept.setItem(key, value) } } })
    choice.takeEarlier(lent(false))
    await choice.take()
    choice.delivered()
    expect(choice.pending()).toBe(true)
    expect(choice.on()).toBe(false)
  })
})
