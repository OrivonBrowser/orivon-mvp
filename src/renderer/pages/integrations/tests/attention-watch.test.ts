import { describe, expect, it } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import { watchAttention } from '../attention.js'
import type { IntegrationRow, Snapshot } from '../types.js'

const row = (extra: Partial<IntegrationRow> = {}): IntegrationRow => ({
  id: 'a', key: 'k', type: 'network-node', name: 'A', builtIn: false, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: false, ...extra
})
const WORKING: Snapshot = { rows: [row()], groups: [], gaps: [] }
const FAILING: Snapshot = { rows: [row({ health: { status: 'failing', reason: 'it does not answer' } })], groups: [], gaps: [] }

/** A bridge whose `list` answers come from `replies`, one at a time, and whose events the test sends. */
function fakeBridge (replies: Array<Snapshot | 'fail' | 'not-a-list'>) {
  const listeners = new Set<(topic: string, payload: unknown) => void>()
  const asked: unknown[] = []
  const held: Array<() => void> = []
  let gate: Promise<void> | null = null
  const bridge: OrivonInternal = {
    page: 'settings',
    platform: 'linux',
    request: async (_domain, command) => {
      asked.push(command)
      if (gate !== null) await gate
      const next = replies.shift()
      if (next === 'fail') throw new Error('no answer')
      return next === 'not-a-list' ? { ok: false } : next
    },
    onEvent: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  return {
    bridge,
    asked,
    listeners,
    emit: (topic: string) => { for (const listener of [...listeners]) listener(topic, undefined) },
    holdAnswers: () => { gate = new Promise<void>((resolve) => { held.push(resolve) }) },
    releaseAnswers: () => { gate = null; for (const resolve of held.splice(0)) resolve() }
  }
}

/** Lets every promise the watch is waiting on run: a timer fires after all of them. */
const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

describe('the watch of Integrations for Settings\' line', () => {
  it('says at once, with no page drawn, whether something needs the person, from one read of the registry', async () => {
    const fake = fakeBridge([FAILING])
    const said: boolean[] = []
    watchAttention((needs) => { said.push(needs) }, () => false, fake.bridge)
    await settle()
    expect(fake.asked).toEqual([{ type: 'list' }])
    expect(said).toEqual([true])
  })

  it('says again after each change main announces, and puts the dot out when nothing needs the person', async () => {
    const fake = fakeBridge([WORKING, FAILING, WORKING])
    const said: boolean[] = []
    watchAttention((needs) => { said.push(needs) }, () => false, fake.bridge)
    await settle()
    fake.emit('integrations.changed')
    await settle()
    fake.emit('something.else')
    await settle()
    fake.emit('integrations.changed')
    await settle()
    expect(said).toEqual([false, true, false])
    expect(fake.asked).toHaveLength(3)
  })

  it('folds the changes that arrive during a read into one more read', async () => {
    const fake = fakeBridge([WORKING, FAILING, WORKING])
    const said: boolean[] = []
    watchAttention((needs) => { said.push(needs) }, () => false, fake.bridge)
    await settle()
    fake.holdAnswers()
    fake.emit('integrations.changed')
    fake.emit('integrations.changed')
    fake.emit('integrations.changed')
    fake.releaseAnswers()
    await settle()
    expect(fake.asked).toHaveLength(3)
    expect(said).toEqual([false, true, false])
  })

  it('keeps what it said when a read fails or the reply is not a list', async () => {
    const fake = fakeBridge([FAILING, 'fail', 'not-a-list', FAILING])
    const said: boolean[] = []
    watchAttention((needs) => { said.push(needs) }, () => false, fake.bridge)
    await settle()
    fake.emit('integrations.changed')
    await settle()
    fake.emit('integrations.changed')
    await settle()
    fake.emit('integrations.changed')
    await settle()
    expect(said).toEqual([true, true])
  })

  it('still reads the change announced during a read that fails', async () => {
    const fake = fakeBridge(['fail', FAILING, WORKING])
    const said: boolean[] = []
    fake.holdAnswers()
    watchAttention((needs) => { said.push(needs) }, () => false, fake.bridge)
    fake.emit('integrations.changed')
    fake.releaseAnswers()
    await settle()
    expect(fake.asked).toHaveLength(2)
    expect(said).toEqual([true])
    // And the watch is not left reading: the next announcement is read.
    fake.emit('integrations.changed')
    await settle()
    expect(fake.asked).toHaveLength(3)
    expect(said).toEqual([true, false])
  })

  it('reads nothing while the body of the section is on show, and reads again once it is not', async () => {
    const fake = fakeBridge([FAILING, WORKING])
    const said: boolean[] = []
    let shown = true
    watchAttention((needs) => { said.push(needs) }, () => shown, fake.bridge)
    fake.emit('integrations.changed')
    await settle()
    expect(fake.asked).toEqual([])
    shown = false
    fake.emit('integrations.changed')
    await settle()
    expect(fake.asked).toEqual([{ type: 'list' }])
    expect(said).toEqual([true])
  })
})
