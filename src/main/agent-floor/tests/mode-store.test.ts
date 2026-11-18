// The store of each agent's mode: what survives a restart, what a damaged file leaves, and what bounds it.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { MAX_MODE_AGENTS, createAgentModeStore } from '../mode-store.js'
import type { ModeChange } from '../mode-store.js'

const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

const principal = (id: string): string => integrationPrincipal('https://agent.example', id) ?? ''
const A = principal('alpha')
const B = principal('beta')

function folder (): string {
  const made = mkdtempSync(join(tmpdir(), 'agent-modes-'))
  folders.push(made)
  return made
}

function open (path: string, agents: readonly string[] = [A, B], privateSession = false) {
  return createAgentModeStore({ path, isAgent: (who) => agents.includes(who), privateSession })
}

describe('the mode of an agent', () => {
  it('is Manual until the person chooses another, for an agent and for a principal nobody has heard of', () => {
    const store = open(join(folder(), 'agent-modes.json'))
    expect(store.modeOf(A)).toBe('manual')
    expect(store.modeOf(principal('nobody'))).toBe('manual')
    expect(store.list()).toEqual([])
  })

  it('is kept per agent and read back after a restart', () => {
    const path = join(folder(), 'agent-modes.json')
    const store = open(path)
    expect(store.setMode(A, 'auto')).toEqual({ ok: true, mode: 'auto' })
    expect(store.setMode(B, 'plan')).toEqual({ ok: true, mode: 'plan' })
    expect(store.modeOf(A)).toBe('auto')
    const again = open(path)
    expect(again.modeOf(A)).toBe('auto')
    expect(again.modeOf(B)).toBe('plan')
  })

  it('goes back to Manual when the person chooses Manual, and keeps no entry for it', () => {
    const path = join(folder(), 'agent-modes.json')
    const store = open(path)
    store.setMode(A, 'edits')
    store.setMode(A, 'manual')
    expect(store.modeOf(A)).toBe('manual')
    expect(store.list()).toEqual([])
    expect(open(path).modeOf(A)).toBe('manual')
  })

  it('is written whole, and only the person can read it', () => {
    const path = join(folder(), 'sub', 'agent-modes.json')
    open(path).setMode(A, 'plan')
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, agents: [{ principal: A, mode: 'plan', autoAccepted: false }] })
    expect(readFileSync(path, 'utf8')).not.toMatch(/\n\s/)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})

describe('what a change is checked against', () => {
  it('refuses a value that is not one of the four modes, and changes nothing', () => {
    const store = open(join(folder(), 'agent-modes.json'))
    for (const value of ['bypass', 'Auto', '', null, undefined, 3, {}, ['auto']]) expect(store.setMode(A, value)).toEqual({ ok: false, reason: 'unknown-mode' })
    expect(store.modeOf(A)).toBe('manual')
  })

  it('refuses a principal the registry does not hold as an AI agent, so a site or an integration has no mode', () => {
    const store = open(join(folder(), 'agent-modes.json'), [A])
    expect(store.setMode(B, 'auto')).toEqual({ ok: false, reason: 'unknown-agent' })
    expect(store.setMode('https://site.example', 'auto')).toEqual({ ok: false, reason: 'unknown-agent' })
    expect(store.acceptAuto(B)).toEqual({ ok: false, reason: 'unknown-agent' })
    expect(store.list()).toEqual([])
  })

  it('keeps nothing and says so when the disk refuses the write', () => {
    const base = folder()
    // The file's place is a directory, so the write cannot land.
    const path = join(base, 'agent-modes.json')
    mkdirSync(path)
    const store = open(path)
    expect(store.setMode(A, 'auto')).toEqual({ ok: false, reason: 'not-saved' })
    expect(store.modeOf(A)).toBe('manual')
    expect(store.acceptAuto(A)).toEqual({ ok: false, reason: 'not-saved' })
    expect(store.autoAccepted(A)).toBe(false)
  })
})

describe('a file that cannot be trusted', () => {
  const read = (content: string): ReturnType<typeof open> => {
    const path = join(folder(), 'agent-modes.json')
    writeFileSync(path, content)
    return open(path)
  }

  it('leaves every agent in Manual when the file is not JSON, is of another version or holds no list', () => {
    for (const content of ['', 'not json', '{', '[]', 'null', JSON.stringify({ version: 2, agents: [{ principal: A, mode: 'auto' }] }), JSON.stringify({ version: 1 }), JSON.stringify({ version: 1, agents: 'auto' })]) {
      expect(read(content).modeOf(A), content).toBe('manual')
    }
  })

  it('reads a mode it does not know as the default, keeping the person\'s yes to Auto, and drops an entry that is no agent principal', () => {
    const store = read(JSON.stringify({ version: 1, agents: [
      { principal: A, mode: 'bypass', autoAccepted: true },
      { principal: B, mode: 'plan' },
      { principal: 'https://site.example', mode: 'auto' },
      { principal: 'internal:payments', mode: 'auto' },
      { principal: 7, mode: 'auto' },
      null,
      'auto'
    ] }))
    expect(store.modeOf(A)).toBe('manual')
    expect(store.autoAccepted(A)).toBe(true)
    expect(store.modeOf(B)).toBe('plan')
    expect(store.modeOf('https://site.example')).toBe('manual')
    expect(store.modeOf('internal:payments')).toBe('manual')
    expect(store.list().map((entry) => entry.principal)).toEqual([A, B])
  })

  it('reads an agent once when the file names it twice, and reads an entry that sets nothing as none', () => {
    const store = read(JSON.stringify({ version: 1, agents: [{ principal: A, mode: 'auto' }, { principal: A, mode: 'plan' }, { principal: B, mode: 'manual' }] }))
    expect(store.modeOf(A)).toBe('auto')
    expect(store.list()).toHaveLength(1)
  })

  it('reads no more entries than it keeps', () => {
    const agents = Array.from({ length: MAX_MODE_AGENTS + 10 }, (_unused, index) => ({ principal: principal(`agent-${String(index)}`), mode: 'auto' }))
    expect(read(JSON.stringify({ version: 1, agents })).list()).toHaveLength(MAX_MODE_AGENTS)
  })
})

describe('what bounds the store', () => {
  it('refuses the entry past the bound, and still lets an agent that has one change or go back to Manual', () => {
    const ids = Array.from({ length: MAX_MODE_AGENTS + 1 }, (_unused, index) => principal(`agent-${String(index)}`))
    const store = createAgentModeStore({ path: join(folder(), 'agent-modes.json'), isAgent: () => true })
    for (const id of ids.slice(0, MAX_MODE_AGENTS)) expect(store.setMode(id, 'edits').ok).toBe(true)
    expect(store.setMode(ids[MAX_MODE_AGENTS] ?? '', 'auto')).toEqual({ ok: false, reason: 'full' })
    expect(store.acceptAuto(ids[MAX_MODE_AGENTS] ?? '')).toEqual({ ok: false, reason: 'full' })
    expect(store.setMode(ids[MAX_MODE_AGENTS] ?? '', 'manual')).toEqual({ ok: true, mode: 'manual' })
    expect(store.setMode(ids[0] ?? '', 'plan').ok).toBe(true)
    expect(store.setMode(ids[1] ?? '', 'manual').ok).toBe(true)
    expect(store.setMode(ids[MAX_MODE_AGENTS] ?? '', 'auto').ok).toBe(true)
    expect(store.list()).toHaveLength(MAX_MODE_AGENTS)
  })
})

describe('the first question of Auto', () => {
  it('records the person\'s yes for that agent only, leaves the mode as it is, and keeps it across a restart and a change of mode', () => {
    const path = join(folder(), 'agent-modes.json')
    const store = open(path)
    expect(store.autoAccepted(A)).toBe(false)
    expect(store.acceptAuto(A)).toEqual({ ok: true, mode: 'manual' })
    expect(store.modeOf(A)).toBe('manual')
    expect(store.autoAccepted(B)).toBe(false)
    store.setMode(A, 'auto')
    store.setMode(A, 'plan')
    const again = open(path)
    expect(again.autoAccepted(A)).toBe(true)
    expect(again.modeOf(A)).toBe('plan')
    again.setMode(A, 'manual')
    expect(again.autoAccepted(A)).toBe(true)
    expect(again.list()).toEqual([{ principal: A, mode: 'manual', autoAccepted: true }])
  })
})

describe('when an agent goes', () => {
  it('forgets the entry of a principal that is not held, its yes to Auto too, and tells who changed mode', () => {
    const path = join(folder(), 'agent-modes.json')
    const store = open(path)
    store.setMode(A, 'auto')
    store.acceptAuto(A)
    store.setMode(B, 'plan')
    const changes: ModeChange[] = []
    store.onChange((change) => changes.push(change))
    expect(store.forgetUnless((who) => who === B)).toBe(1)
    expect(store.modeOf(A)).toBe('manual')
    expect(store.autoAccepted(A)).toBe(false)
    expect(store.modeOf(B)).toBe('plan')
    expect(changes).toEqual([{ principal: A, mode: 'manual' }])
    expect(open(path).list().map((entry) => entry.principal)).toEqual([B])
  })

  it('does nothing, and writes nothing, when every entry is still held', () => {
    const path = join(folder(), 'agent-modes.json')
    const store = open(path)
    store.setMode(A, 'edits')
    const before = readFileSync(path, 'utf8')
    expect(store.forgetUnless(() => true)).toBe(0)
    expect(readFileSync(path, 'utf8')).toBe(before)
  })
})

describe('the notice of a change', () => {
  it('goes to every listener after the change is saved, once per change, and not for a choice that changes nothing', () => {
    const store = open(join(folder(), 'agent-modes.json'))
    const heard: ModeChange[][] = [[], []]
    const stop = store.onChange((change) => heard[0]?.push(change))
    store.onChange((change) => heard[1]?.push(change))
    store.setMode(A, 'plan')
    store.setMode(A, 'plan')
    store.setMode(A, 'edits')
    stop()
    store.setMode(A, 'manual')
    expect(heard[0]).toEqual([{ principal: A, mode: 'plan' }, { principal: A, mode: 'edits' }])
    expect(heard[1]).toEqual([{ principal: A, mode: 'plan' }, { principal: A, mode: 'edits' }, { principal: A, mode: 'manual' }])
  })

  it('does not stop for a listener that throws', () => {
    const store = open(join(folder(), 'agent-modes.json'))
    const heard: ModeChange[] = []
    store.onChange(() => { throw new Error('a listener broke') })
    store.onChange((change) => heard.push(change))
    expect(store.setMode(A, 'auto')).toEqual({ ok: true, mode: 'auto' })
    expect(heard).toEqual([{ principal: A, mode: 'auto' }])
  })

  it('tells nobody when the change was not saved', () => {
    const path = join(folder(), 'agent-modes.json')
    mkdirSync(path)
    const store = open(path)
    const heard: ModeChange[] = []
    store.onChange((change) => heard.push(change))
    store.setMode(A, 'auto')
    expect(heard).toEqual([])
  })
})

describe('a private session', () => {
  it('keeps the modes in memory, reads no file and writes none', () => {
    const path = join(folder(), 'agent-modes.json')
    writeFileSync(path, JSON.stringify({ version: 1, agents: [{ principal: A, mode: 'auto' }] }))
    const store = open(path, [A, B], true)
    expect(store.modeOf(A)).toBe('manual')
    store.setMode(B, 'plan')
    expect(store.modeOf(B)).toBe('plan')
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ version: 1, agents: [{ principal: A, mode: 'auto' }] })
  })
})
