import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_SESSIONS, SESSION_IDLE_MS } from '../limits.js'
import { createSessionManager } from '../session-manager.js'
import type { SessionManager } from '../session-manager.js'
import { fakeNative } from '../../tests/fake-native.js'
import type { FakeNative } from '../../tests/fake-native.js'
import { assistant, request, user } from './builders.js'

let fake: FakeNative
let manager: SessionManager
let clock: number

beforeEach(() => {
  fake = fakeNative()
  clock = 1_000_000
  manager = createSessionManager({ native: fake.native, version: async () => '2.1.296', now: () => clock })
})
afterEach(async () => {
  await manager.endAll()
  await fake.dispose()
})

const lease = async (name: string): Promise<Awaited<ReturnType<SessionManager['lease']>>> => await manager.lease(request([user(name)]), 'haiku', undefined, name)

describe('how many sessions, and for how long', () => {
  it('keeps at most the bound open: a new conversation ends the one idle longest', async () => {
    const leases = []
    for (let at = 0; at < MAX_SESSIONS; at += 1) {
      clock += 10
      const held = await lease(`c${String(at)}`)
      await manager.finish(held, [], true)
      leases.push(held)
    }
    expect(manager.open()).toBe(MAX_SESSIONS)
    await lease('another')
    expect(manager.open()).toBe(MAX_SESSIONS)
    expect(leases[0]?.session.ended).toBe(true)
    expect(leases[1]?.session.ended).toBe(false)
    await expect.poll(() => fake.running()).toBe(MAX_SESSIONS)
  }, 30_000)

  it('refuses a new conversation, as busy, when every session is answering', async () => {
    for (let at = 0; at < MAX_SESSIONS; at += 1) await lease(`c${String(at)}`)
    await expect(lease('one more')).rejects.toMatchObject({ code: 'unavailable', platformCode: 'rate-limit' })
    expect(manager.open()).toBe(MAX_SESSIONS)
  }, 30_000)

  it('lets one caller answer in all but one of the sessions, so another caller is still answered', async () => {
    const from = async (caller: string, name: string): Promise<unknown> => await manager.lease(request([user(name)]), 'haiku', undefined, name, { caller })
    const asked = await Promise.allSettled(Array.from({ length: MAX_SESSIONS }, async (_, at) => await from('one', `c${String(at)}`)))
    expect(asked.filter((each) => each.status === 'fulfilled')).toHaveLength(MAX_SESSIONS - 1)
    await expect(from('one', 'again')).rejects.toMatchObject({ platformCode: 'rate-limit' })
    await from('two', 'theirs')
    expect(manager.open()).toBe(MAX_SESSIONS)
  }, 30_000)

  it('ends a session that was idle longer than the bound, and only that', async () => {
    const idle = await lease('idle')
    await manager.finish(idle, [], true)
    clock += SESSION_IDLE_MS - 1000
    const recent = await lease('recent')
    await manager.finish(recent, [], true)
    const busy = await lease('busy')
    clock += 2000
    await manager.sweep()
    expect(idle.session.ended).toBe(true)
    expect(recent.session.ended).toBe(false)
    expect(busy.session.ended).toBe(false)
  })

  it('ends every session, with its program, when asked to', async () => {
    await lease('one')
    await lease('two')
    await manager.endAll()
    expect(manager.open()).toBe(0)
    await expect.poll(() => fake.running()).toBe(0)
  })

  it('ends a session whose call has no conversation when its answer is read', async () => {
    const held = await manager.lease(request([user('x')]), 'haiku', undefined, undefined)
    await manager.finish(held, [], true)
    expect(held.session.ended).toBe(true)
    expect(manager.open()).toBe(0)
  })
})

describe('what the program is told', () => {
  it('gets the instructions on its input and the fixed line when there are none, never on its command line', async () => {
    await manager.lease(request([user('a')], { instructions: 'Keep it short.' }), 'haiku', undefined, undefined)
    const { instructions: _none, ...bare } = request([user('b')])
    await manager.lease(bare, 'haiku', undefined, undefined)
    const started = fake.records().filter((record) => record['servers'] !== undefined)
    expect(started.map((record) => record['instructions'])).toEqual(['Keep it short.', 'You are a helpful assistant.'])
    for (const record of started) expect(record['args']).not.toContain('Keep it short.')
  })

  it('writes a first turn and a continued turn that begin with a slash as words: the program is never given a command', async () => {
    const first = await manager.lease(request([user('/config')]), 'haiku', undefined, 'c')
    await expect.poll(() => fake.turns().length).toBe(1)
    await manager.finish(first, [], true)
    await manager.lease(request([user('/config'), assistant({ type: 'text', text: '' }), user('  /help')]), 'haiku', undefined, 'c')
    await expect.poll(() => fake.turns().length).toBe(2)
    expect(fake.turns().map((turn) => [turn['command'], turn['text']])).toEqual([[false, 'User: /config'], [false, 'User:   /help']])
  })

  it('leaves a turn that does not begin with a slash as it is', async () => {
    await manager.lease(request([user('see /help')]), 'haiku', undefined, undefined)
    await expect.poll(() => fake.turns()[0]?.['text']).toBe('see /help')
  })
})
