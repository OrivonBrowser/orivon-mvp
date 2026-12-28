import type { WebContents } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { importDomain } from '../import-domain.js'
import type { ImportHost } from '../import-domain.js'
import type { ImportResult, ImportSource } from '../import-types.js'

const SOURCES: ImportSource[] = [
  { browser: 'chrome', family: 'chromium', profile: 'Person 1', dir: '/secret/path/Default' },
  { browser: 'firefox', family: 'firefox', profile: 'default', dir: '/secret/path/ff' }
]
const RESULT: ImportResult = { bookmarks: 2, pages: 3, skipped: 0, known: 0, target: 'bar' }

type Call = (command: unknown) => Promise<unknown>

/** The ids a `detect` hands out, in the order the profiles were found. */
async function detected (call: Call): Promise<string[]> {
  return ((await call({ type: 'detect' })) as { sources: Array<{ id: string }> }).sources.map((source) => source.id)
}

function setup (overrides: Partial<ImportHost> = {}) {
  const host: ImportHost = {
    isPrivate: false,
    detect: vi.fn(async () => SOURCES),
    historyOn: () => true,
    managerAvailable: () => true,
    run: vi.fn(async () => RESULT),
    runFile: vi.fn(async () => RESULT),
    openManager: vi.fn(),
    openReport: vi.fn(),
    ...overrides
  }
  const domain = importDomain(host)
  const call = async (command: unknown): Promise<unknown> => await domain.handle(command, { page: 'import', contents: {} as WebContents })
  return { host, domain, call }
}

describe('the import domain', () => {
  it('is for the Import page only', () => {
    expect(setup().domain.pages).toEqual(['import'])
  })

  it('lists the profiles by an opaque id and names no path', async () => {
    const { call } = setup()
    const reply = await call({ type: 'detect' })
    expect(reply).toEqual({
      private: false,
      sources: [{ id: expect.stringMatching(/^[0-9a-f]{16}$/), key: 'chrome', browser: 'Chrome', profile: 'Person 1' }, { id: expect.stringMatching(/^[0-9a-f]{16}$/), key: 'firefox', browser: 'Firefox', profile: 'default' }],
      historyOn: true,
      manager: true
    })
    expect(JSON.stringify(reply)).not.toContain('Default')
    expect(JSON.stringify(reply)).not.toContain('/secret')
  })

  it('runs the profile the id names, with what was ticked', async () => {
    const { call, host } = setup()
    const [, second] = await detected(call)
    expect(await call({ type: 'run', id: second, bookmarks: true, history: false })).toEqual({ result: RESULT })
    expect(host.run).toHaveBeenCalledWith(SOURCES[1], { bookmarks: true, history: false }, expect.any(Function))
  })

  it('keeps an id meaning the same profile when another page detects again and the list changes', async () => {
    let found = SOURCES
    const { call, host } = setup({ detect: vi.fn(async () => found) })
    const [, firefox] = await detected(call)
    // A second Import page detects when the Chrome profile is gone: the list is shorter and would renumber by position.
    found = [SOURCES[1] as ImportSource]
    const [again] = await detected(call)
    expect(again).toBe(firefox)
    await call({ type: 'run', id: firefox, bookmarks: true, history: false })
    expect(host.run).toHaveBeenCalledWith(SOURCES[1], { bookmarks: true, history: false }, expect.any(Function))
  })

  it('gives different ids to each run of the browser, so one cannot be guessed from another', async () => {
    const first = await detected(setup().call)
    const second = await detected(setup().call)
    expect(first[0]).not.toBe(second[0])
  })

  it('does not import history while it is off, whatever the page asks', async () => {
    const { call, host } = setup({ historyOn: () => false })
    const [first] = await detected(call)
    await call({ type: 'run', id: first, bookmarks: true, history: true })
    expect(host.run).toHaveBeenCalledWith(SOURCES[0], { bookmarks: true, history: false }, expect.any(Function))
    expect(await call({ type: 'run', id: first, bookmarks: false, history: true })).toBeUndefined()
  })

  it.each([
    undefined, null, 5, 'x', {}, { type: 'nothing' }, { type: 'run' }, { type: 'run', id: '7', bookmarks: true, history: true },
    { type: 'run', id: '-1', bookmarks: true, history: true }, { type: 'run', id: '0.5', bookmarks: true, history: true }, { type: 'run', id: 0, bookmarks: true, history: true },
    { type: 'run', id: '0', bookmarks: 'yes', history: true }, { type: 'run', id: '0', bookmarks: true }, { type: 'run', id: '0', bookmarks: false, history: false },
    { type: 'run', id: '__proto__', bookmarks: true, history: true }, { type: 'run', path: '/etc/passwd', bookmarks: true, history: true },
    { type: 'open' }, { type: 'open', target: 'history' }
  ])('refuses a request of the wrong shape: %j', async (command) => {
    const { call, host } = setup()
    await detected(call)
    expect(await call(command)).toBeUndefined()
    expect(host.run).not.toHaveBeenCalled()
    expect(host.openManager).not.toHaveBeenCalled()
  })

  it('refuses a run before any detection', async () => {
    const { call, host } = setup()
    expect(await call({ type: 'run', id: '0123456789abcdef', bookmarks: true, history: true })).toBeUndefined()
    expect(host.run).not.toHaveBeenCalled()
  })

  it('runs one import at a time', async () => {
    let finish: (result: ImportResult) => void = () => {}
    let started = 0
    const { call } = setup({ run: () => { started += 1; return started === 1 ? new Promise((resolve) => { finish = resolve }) : Promise.resolve(RESULT) } })
    const [one, two] = await detected(call)
    const first = call({ type: 'run', id: one, bookmarks: true, history: true })
    expect(await call({ type: 'run', id: two, bookmarks: true, history: true })).toEqual({ busy: true })
    expect(await call({ type: 'runHtml' })).toEqual({ busy: true })
    finish(RESULT)
    expect(await first).toEqual({ result: RESULT })
    expect(await call({ type: 'run', id: one, bookmarks: true, history: true })).toBeDefined()
  })

  it('imports a file through the dialog, and answers a cancelled dialog as such', async () => {
    const a = setup()
    expect(await a.call({ type: 'runHtml' })).toEqual({ result: RESULT })
    const b = setup({ runFile: async () => undefined })
    expect(await b.call({ type: 'runHtml' })).toEqual({ cancelled: true })
  })

  it('opens the bookmark manager only when there is one', async () => {
    const a = setup()
    expect(await a.call({ type: 'open', target: 'bookmarks' })).toEqual({ ok: true })
    expect(a.host.openManager).toHaveBeenCalledTimes(1)
    const b = setup({ managerAvailable: () => false })
    expect(await b.call({ type: 'open', target: 'bookmarks' })).toBeUndefined()
  })

  it('reads nothing and answers the same to every request in a private window', async () => {
    const { call, host } = setup({ isPrivate: true })
    for (const command of [{ type: 'detect' }, { type: 'run', id: '0', bookmarks: true, history: true }, { type: 'runHtml' }, { type: 'open', target: 'bookmarks' }, { type: 'report' }, undefined, { type: 'nothing' }]) {
      expect(await call(command)).toEqual({ private: true })
    }
    expect(host.detect).not.toHaveBeenCalled()
    expect(host.run).not.toHaveBeenCalled()
    expect(host.runFile).not.toHaveBeenCalled()
    expect(host.openManager).not.toHaveBeenCalled()
    expect(host.openReport).not.toHaveBeenCalled()
  })
})

describe('a profile or a file that could not be read', () => {
  afterEach(() => { setProblemNoter(() => undefined) })

  const noting = (): NewProblem[] => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return `${String(noted.length).padStart(16, '0')}` })
    return noted
  }

  it('is noted in area import with the words the page shows, a code and the error as detail', async () => {
    const noted = noting()
    const { call } = setup({ run: async (_source, _what, unreadable) => { unreadable(new Error('database disk image is malformed')); return { ...RESULT, error: 'unreadable' } } })
    const [first] = await detected(call)
    await call({ type: 'run', id: first, bookmarks: true, history: true })
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'import', summary: 'This profile could not be read.', code: 'unreadable' })
    expect(noted[0]?.detail).toContain('database disk image is malformed')
    expect(JSON.stringify(noted)).not.toContain('/secret')
  })

  it('says it is a file, for a file', async () => {
    const noted = noting()
    const { call } = setup({ runFile: async (_contents, unreadable) => { unreadable('no text'); return { ...RESULT, error: 'unreadable' } } })
    await call({ type: 'runHtml' })
    expect(noted).toMatchObject([{ area: 'import', summary: 'This file could not be read.', code: 'unreadable', detail: 'no text' }])
  })

  it('opens the report at the note main made, and the page names none', async () => {
    noting()
    const { call, host } = setup({ run: async (_source, _what, unreadable) => { unreadable(new Error('x')); return { ...RESULT, error: 'unreadable' } } })
    const [first] = await detected(call)
    await call({ type: 'run', id: first, bookmarks: true, history: true })
    expect(await call({ type: 'report', problem: 'ffffffffffffffff', path: '/problem/ffffffffffffffff' })).toEqual({ ok: true })
    expect(host.openReport).toHaveBeenCalledExactlyOnceWith(expect.anything(), '0000000000000001')
  })

  it('leaves no note to open once a later import went through, or before any failed', async () => {
    noting()
    let fail = true
    const { call, host } = setup({ run: async (_source, _what, unreadable) => { if (fail) unreadable(new Error('x')); return RESULT } })
    await call({ type: 'report' })
    expect(host.openReport).toHaveBeenLastCalledWith(expect.anything(), undefined)
    const [first] = await detected(call)
    await call({ type: 'run', id: first, bookmarks: true, history: true })
    fail = false
    await call({ type: 'run', id: first, bookmarks: true, history: true })
    await call({ type: 'report' })
    expect(host.openReport).toHaveBeenLastCalledWith(expect.anything(), undefined)
  })
})
