import { existsSync, readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_INSTRUCTIONS, MAX_SESSIONS, SESSION_IDLE_MS } from '../limits.js'
import { createSessionManager } from '../session-manager.js'
import type { SessionManager } from '../session-manager.js'
import { alive, assistant, fixtureRun, request, until, user } from './fixture-support.js'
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

const lease = async (name: string): Promise<Awaited<ReturnType<SessionManager['lease']>>> => await manager.lease(request([user(name)]), 'haiku', undefined, name)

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
    const held = await manager.lease(request([user('once')]), 'haiku', undefined, undefined)
    expect(manager.open()).toBe(1)
    await manager.finish(held, [], true)
    expect(manager.open()).toBe(0)
  })
})

describe('what the program is told', () => {
  it('starts with the flag that turns every slash command and skill off, and reads its instructions from a file only the person can read', async () => {
    await manager.lease(request([user('hello')], { instructions: 'Answer in one line.' }), 'haiku', undefined, 'c1')
    expect(await until(() => run.starts().length === 1)).toBe(true)
    const [start] = run.starts()
    expect(start?.args).toContain('--disable-slash-commands')
    expect(start?.args).not.toContain('--system-prompt')
    expect(start?.args.join(' ')).not.toContain('Answer in one line.')
    const at = start?.args.indexOf('--system-prompt-file') ?? -1
    expect(at).toBeGreaterThan(0)
    expect(start?.instructionsFile).toBe(start?.args[at + 1])
    expect(start?.instructions).toBe('Answer in one line.')
    if (process.platform !== 'win32') expect(start?.instructionsMode).toBe(0o600)
    expect(start?.instructionsFile?.startsWith(run.workDir)).toBe(true)
  })

  it('gives a call with no instructions the fixed line, in the file', async () => {
    await manager.lease({ model: 'haiku', input: [user('hello')] }, 'haiku', undefined, 'c1')
    expect(await until(() => run.starts().length === 1)).toBe(true)
    expect(run.starts()[0]?.instructions).toBe(DEFAULT_INSTRUCTIONS)
  })

  it('removes the file of the instructions with the session', async () => {
    const held = await manager.lease(request([user('hello')]), 'haiku', undefined, 'c1')
    expect(await until(() => run.starts().length === 1)).toBe(true)
    const file = run.starts()[0]?.instructionsFile ?? ''
    expect(existsSync(file)).toBe(true)
    await manager.finish(held, [], false)
    expect(existsSync(file)).toBe(false)
    expect(readdirSync(run.workDir)).toEqual([])
  })

  it('writes a first turn that begins with a slash as words: the program is never given a command', async () => {
    for (const [at, text] of ['/config permissionMode=acceptEdits', '  /help', '\n/model opus'].entries()) {
      await manager.lease(request([user(text)]), 'haiku', undefined, `c${at}`)
    }
    expect(await until(() => run.turns().length === 3)).toBe(true)
    const turns = run.turns()
    expect(turns.map((turn) => turn.command)).toEqual([false, false, false])
    expect(turns.map((turn) => turn.text).sort()).toEqual(['User:   /help', 'User: \n/model opus', 'User: /config permissionMode=acceptEdits'].sort())
  })

  it('writes a continued turn that begins with a slash as words as well', async () => {
    const first = await manager.lease(request([user('hello')]), 'haiku', undefined, 'c1')
    await manager.finish(first, [], true)
    const second = await manager.lease(request([user('hello'), assistant({ type: 'text', text: 'hi' }), user('  /config model=opus')]), 'haiku', undefined, 'c1')
    expect(second.session, 'it went on in the same program').toBe(first.session)
    expect(await until(() => run.turns().length === 2)).toBe(true)
    expect(run.starts()).toHaveLength(1)
    expect(run.turns().map((turn) => turn.text)).toEqual(['hello', 'User:   /config model=opus'])
    expect(run.turns().some((turn) => turn.command)).toBe(false)
  })

  it('leaves a turn that does not begin with a slash as it is', async () => {
    await manager.lease(request([user('what is /config?')]), 'haiku', undefined, 'c1')
    expect(await until(() => run.turns().length === 1)).toBe(true)
    expect(run.turns()[0]?.text).toBe('what is /config?')
  })
})
