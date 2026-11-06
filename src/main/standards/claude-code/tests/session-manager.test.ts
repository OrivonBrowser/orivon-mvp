import { readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_SESSIONS, SESSION_IDLE_MS } from '../limits.js'
import { createSessionManager } from '../session-manager.js'
import type { SessionManager } from '../session-manager.js'
import { alive, fixtureRun, request, until, user } from './fixture-support.js'
import type { FixtureRun } from './fixture-support.js'

let run: FixtureRun
let manager: SessionManager
let clock: number

beforeEach(() => {
  run = fixtureRun()
  clock = 1_000_000
  manager = createSessionManager({ program: async () => run.program, env: () => ({}), workDir: run.workDir, now: () => clock })
})
afterEach(async () => {
  await manager.endAll()
  run.remove()
})

const lease = async (name: string): Promise<Awaited<ReturnType<SessionManager['lease']>>> => await manager.lease(request([user(name)]), 'haiku', name)

describe('how many sessions, and for how long', () => {
  it('keeps at most the bound open: a new conversation ends the one idle longest', async () => {
    const leases = []
    for (let at = 0; at < MAX_SESSIONS; at += 1) {
      clock += 10
      const held = await lease(`c${at}`)
      await manager.finish(held, [], true)
      leases.push(held)
    }
    expect(manager.open()).toBe(MAX_SESSIONS)
    const oldest = leases[0]?.session.pid ?? 0
    expect(alive(oldest)).toBe(true)
    await lease('another')
    expect(manager.open()).toBe(MAX_SESSIONS)
    expect(await until(() => !alive(oldest))).toBe(true)
    expect(leases[0]?.session.ended).toBe(true)
    expect(leases[1]?.session.ended).toBe(false)
  })

  it('refuses a new conversation, as busy, when every session is answering', async () => {
    for (let at = 0; at < MAX_SESSIONS; at += 1) await lease(`c${at}`)
    await expect(lease('one more')).rejects.toMatchObject({ code: 'unavailable', platformCode: 'rate-limit' })
    expect(manager.open()).toBe(MAX_SESSIONS)
  })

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
    expect(busy.session.ended, 'a session that is answering is never swept').toBe(false)
    expect(manager.open()).toBe(2)
    clock += SESSION_IDLE_MS
    await manager.finish(busy, [], true)
    await manager.sweep()
    expect(recent.session.ended).toBe(true)
    expect(busy.session.ended, 'it went idle just now').toBe(false)
    expect(manager.open()).toBe(1)
  })

  it('ends every session, with its program and its folder, when asked to', async () => {
    const one = await lease('one')
    await manager.finish(one, [], true)
    await lease('two')
    const pids = run.starts().map((start) => start.pid)
    expect(readdirSync(run.workDir)).toHaveLength(2)
    await manager.endAll()
    expect(manager.open()).toBe(0)
    expect(await until(() => pids.every((pid) => !alive(pid)))).toBe(true)
    expect(readdirSync(run.workDir)).toEqual([])
  })

  it('ends a session whose call has no conversation when its answer is read', async () => {
    const held = await manager.lease(request([user('once')]), 'haiku', undefined)
    expect(manager.open()).toBe(1)
    await manager.finish(held, [], true)
    expect(manager.open()).toBe(0)
  })
})
