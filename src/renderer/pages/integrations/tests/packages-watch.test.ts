import { describe, expect, it } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import { watchPackages } from '../packages-watch.js'
import type { PackageCard } from '../types.js'

const card = (name: string): PackageCard => ({ name, title: name, builtIn: false, verified: false, members: [], hasGui: false })

/** A bridge whose `packages` answers come from `replies`, one at a time, and whose events the test sends. */
function fakeBridge (replies: Array<readonly PackageCard[] | 'fail' | 'not-a-list'>) {
  const listeners = new Set<(topic: string, payload: unknown) => void>()
  const asked: unknown[] = []
  const bridge: OrivonInternal = {
    page: 'settings',
    platform: 'linux',
    request: async (_domain, command) => {
      asked.push(command)
      const next = replies.shift()
      if (next === 'fail') throw new Error('no answer')
      return next === 'not-a-list' || next === undefined ? { ok: false, reason: 'unavailable' } : { ok: true, packages: next }
    },
    onEvent: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  return { bridge, asked, emit: (topic: string) => { for (const listener of [...listeners]) listener(topic, undefined) } }
}

/** Lets every promise the watch is waiting on run: a timer fires after all of them. */
const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

describe('the watch of the packages for Settings\' search', () => {
  it('reads the packages at once, with no pictures, and says them', async () => {
    const fake = fakeBridge([[card('com.example.a')]])
    const said: string[][] = []
    watchPackages((cards) => { said.push(cards.map((each) => each.name)) }, fake.bridge)
    await settle()
    expect(fake.asked).toEqual([{ type: 'packages', pictures: false }])
    expect(said).toEqual([['com.example.a']])
  })

  it('reads again after a change main announces, and after nothing else', async () => {
    const fake = fakeBridge([[card('com.example.a')], [card('com.example.a'), card('com.example.b')]])
    const said: string[][] = []
    watchPackages((cards) => { said.push(cards.map((each) => each.name)) }, fake.bridge)
    await settle()
    fake.emit('wallet.changed')
    await settle()
    expect(said).toHaveLength(1)
    fake.emit('integrations.changed')
    await settle()
    expect(said).toEqual([['com.example.a'], ['com.example.a', 'com.example.b']])
  })

  it('never says fewer packages than it held when a read fails or main says it cannot list, and reads again at the next change', async () => {
    const fake = fakeBridge([[card('com.example.a')], 'fail', 'not-a-list', [card('com.example.c')]])
    const said: string[][] = []
    watchPackages((cards) => { said.push(cards.map((each) => each.name)) }, fake.bridge)
    await settle()
    fake.emit('integrations.changed')
    await settle()
    fake.emit('integrations.changed')
    await settle()
    expect(said.every((cards) => cards.join() === 'com.example.a')).toBe(true)
    fake.emit('integrations.changed')
    await settle()
    expect(said.at(-1)).toEqual(['com.example.c'])
  })
})
