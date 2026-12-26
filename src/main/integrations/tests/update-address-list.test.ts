// An update of an Address list whose path changes gives every connected site another address: a look nobody pressed asks first, saying so, and a reload is the person's own press.
import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { recordedHosting } from './check-hosting-rig.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const KEEP = 0
const FIRST = 'm/44\'/60\'/1\'/0/{i}'
const SECOND = 'm/44\'/60\'/2\'/0/{i}'
const list = { type: 'address-list', id: 'mine', name: 'My accounts', codes: ['ETH_0_1'], entry: 'list.html' } as Integration
const files = (words: string): Record<string, string> => ({ 'list.html': `<!doctype html><title>${words}</title>` })

/** The list installed, then its site serving other files whose page describes `path`. */
async function updating (path: string) {
  const made = createRig({ site: { integrations: [list], files: files('one') } })
  rigs.push(made)
  let described = FIRST
  const nodes = recordedHosting((): ConformanceInvoke => async (fn) => {
    if (fn !== 'describe') throw Object.assign(new Error(fn), { code: 'invalid' })
    return { kind: 'derivation', pathTemplate: described }
  })
  const up = updatesRig(made, { nodes })
  expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  const pin = (): string | undefined => made.integrations.grants.list()[0]?.listPins?.['ETH_0_1']
  const first = pin()
  made.asked.length = 0
  described = path
  made.serve({ version: '2.0.0', integrations: [list], files: files('two') })
  return { made, up, pin, first, describes: (next: string): void => { described = next } }
}

describe('an update of an Address list', () => {
  it('moves at a look with no question when it describes the same path', async () => {
    const { made, up, pin, first } = await updating(FIRST)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toEqual([])
    expect(pin()).toBe(first)
  })

  it('asks before a look moves it to another path, naming the coin: Keep changes nothing and is not asked again', async () => {
    const { made, up, pin, first } = await updating(SECOND)
    made.script.press = KEEP
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    expect(made.asked).toHaveLength(1)
    expect(JSON.stringify(made.asked)).toContain('other addresses for ETH_0_1')
    expect(pin()).toBe(first)
  })

  it('still moves later files that describe the first path after a Keep', async () => {
    const { made, up, pin, first, describes } = await updating(SECOND)
    made.script.press = KEEP
    expect(await up.updates.check(ORIGIN)).toEqual({ outcome: 'kept' })
    describes(FIRST)
    made.serve({ version: '3.0.0', integrations: [list], files: files('three') })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toHaveLength(1)
    expect(pin()).toBe(first)
  })

  it('moves to the other path once the person says Update', async () => {
    const { up, pin, first } = await updating(SECOND)
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(pin()).not.toBe(first)
  })

  it('moves at a reload, which the person pressed', async () => {
    const { made, up, pin, first } = await updating(SECOND)
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(made.asked).toEqual([])
    expect(pin()).not.toBe(first)
  })

  it('still asks its second question when the site moved while the first one was open', async () => {
    const renamed = { ...list, name: 'My other accounts' } as Integration
    const made = createRig({ site: { integrations: [list], files: files('one') } })
    rigs.push(made)
    let described = FIRST
    let questions = 0
    const ask: typeof made.deps.ask = async (...args) => {
      const result = await made.deps.ask(...args)
      if ((questions += 1) === 1) made.serve({ version: '3.0.0', integrations: [{ ...renamed, name: 'My third name' } as Integration], files: files('three') })
      return result
    }
    const up = updatesRig(made, { ask, nodes: recordedHosting((): ConformanceInvoke => async () => ({ kind: 'derivation', pathTemplate: described })) })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    described = SECOND
    made.serve({ version: '2.0.0', integrations: [renamed], files: files('two') })
    questions = 0
    made.asked.length = 0
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(JSON.stringify(made.asked.at(-1))).toContain('other addresses for ETH_0_1')
  })
})
