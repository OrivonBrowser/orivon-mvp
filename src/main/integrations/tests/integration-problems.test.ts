import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IntegrationHealth } from '../../../integrations/health.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { LOG_AGAIN_MS } from '../../diagnostics/problem-notes.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { IntegrationNotes, integrationProblem } from '../integration-problems.js'
import type { ProblemRow } from '../integration-problems.js'

const CODE = /^[A-Za-z0-9_.:-]{1,64}$/
const FAILING: IntegrationHealth = { status: 'failing', reason: 'did not answer 3 times', since: 1_700_000_000_000, strikes: 3 }
const NOT_STARTED: IntegrationHealth = { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true }
const WORKING: IntegrationHealth = { status: 'working' }

const installed = (health: IntegrationHealth, over: Partial<ProblemRow> = {}): ProblemRow => ({ id: 'https://relay.example#node', name: 'Relay Example Node', typeWords: 'Ethereum node', health, ...over })
const builtIn = (health: IntegrationHealth, over: Partial<ProblemRow> = {}): ProblemRow => ({ id: 'builtin:orivon-mnemonic', name: 'Orivon Account', typeWords: 'Account', health, ...over })

describe('the problem an integration that failed is noted as', () => {
  it('names a built-in by its Orivon name and says how it failed', () => {
    expect(integrationProblem(builtIn(FAILING))).toMatchObject({ area: 'integration', summary: 'Orivon Account: Failing.', code: 'failing' })
    expect(integrationProblem(builtIn(NOT_STARTED))).toMatchObject({ area: 'integration', summary: 'Orivon Account: Could not start.', code: 'not-started' })
  })

  it('never names an integration someone else wrote, nor the site that offered it, in the words a report carries', () => {
    const problem = integrationProblem(installed(FAILING)) as NewProblem
    expect(problem.summary).toBe('An integration you installed (Ethereum node): Failing.')
    expect(problem.summary).not.toMatch(/relay|example/i)
    expect(integrationProblem(installed(NOT_STARTED))?.summary).toBe('An integration you installed (Ethereum node): Could not start.')
    expect(JSON.stringify(problem)).toContain('Relay Example Node')
    expect(problem.summary).not.toContain('https:')
  })

  it('names a row of a package the build carries by its Orivon name, since no site chose what it is called', () => {
    expect(integrationProblem(installed(FAILING, { shipped: true }))).toMatchObject({ summary: 'Relay Example Node: Failing.', code: 'failing' })
    expect(integrationProblem(installed(NOT_STARTED, { shipped: true }))?.summary).toBe('Relay Example Node: Could not start.')
  })

  it('keeps the same summary whatever the reason is, so a reason that changes with every retry is one note', () => {
    const a = integrationProblem(installed(FAILING))
    const b = integrationProblem(installed({ status: 'failing', reason: 'a different reason, with 5 numbers', since: 5, strikes: 5 }))
    expect(b?.summary).toBe(a?.summary)
    expect(b?.code).toBe(a?.code)
    expect(integrationProblem(installed({ status: 'needs-setup', reason: 'Could not start in the background', startFailed: true }))?.summary)
      .toBe(integrationProblem(installed({ status: 'needs-setup', reason: 'another start failure', startFailed: true }))?.summary)
  })

  it('uses a code a note accepts, and an area diagnostics accepts', () => {
    for (const row of [builtIn(FAILING), installed(NOT_STARTED)]) {
      const problem = integrationProblem(row) as NewProblem
      expect(problem.code).toMatch(CODE)
      expect(problem.area).toMatch(/^[a-z0-9-]{1,32}$/)
    }
  })

  it('puts what only the log should hold into the detail: the row, its name, the reason, and for a failing one its strikes and when it began', () => {
    const failing = integrationProblem(installed(FAILING)) as NewProblem
    expect(failing.detail).toContain('https://relay.example#node')
    expect(failing.detail).toContain('Relay Example Node')
    expect(failing.detail).toContain('did not answer 3 times')
    expect(failing.detail).toContain('3 strikes')
    expect(failing.detail).toContain('2023-11-14T22:13:20.000Z')
    const stopped = integrationProblem(installed(NOT_STARTED)) as NewProblem
    expect(stopped.detail).toContain('Could not start in the background')
    expect(stopped.detail).not.toContain('strikes')
  })

  it('is nothing for a row that works, starts, waits for the person, waits for their OK or is off', () => {
    const quiet: IntegrationHealth[] = [
      WORKING, { status: 'starting' }, { status: 'needs-setup', reason: 'no Bitcoin node', code: 'BTC_NET_0_1_READONLY' as never },
      { status: 'needs-setup', reason: 'Waiting for a key' }, { status: 'needs-ok', reason: 'new publisher' }, { status: 'off' }
    ]
    for (const health of quiet) expect(integrationProblem(installed(health))).toBeUndefined()
  })
})

describe('the notes made of integrations', () => {
  const asked: NewProblem[] = []
  let notes = new IntegrationNotes()

  beforeEach(() => {
    asked.length = 0
    notes = new IntegrationNotes()
    // As diagnostics does: one id for one area and summary.
    const ids = new Map<string, string>()
    setProblemNoter((problem) => {
      asked.push(problem)
      const key = `${problem.area}|${problem.summary}`
      if (!ids.has(key)) ids.set(key, String(ids.size + 1).padStart(16, '0'))
      return ids.get(key)
    })
  })
  afterEach(() => { setProblemNoter(() => undefined) })

  it('notes a failing row and opens a report at its note', () => {
    expect(notes.reportPath(installed(FAILING).id)).toBeUndefined()
    expect(notes.note(installed(FAILING), 1_000)).toBe('0000000000000001')
    expect(notes.reportPath(installed(FAILING).id)).toBe('/problem/0000000000000001')
    expect(asked).toHaveLength(1)
  })

  it('notes a failure that goes on once a minute and not on every look, so the count is not the number of looks', () => {
    notes.note(installed(FAILING), 1_000)
    notes.note(installed(FAILING), 2_000)
    notes.sync([installed(FAILING)], 3_000)
    expect(asked).toHaveLength(1)
    notes.note(installed(FAILING), 1_000 + LOG_AGAIN_MS - 1)
    expect(asked).toHaveLength(1)
    notes.note(installed(FAILING), 1_000 + LOG_AGAIN_MS)
    expect(asked).toHaveLength(2)
  })

  it('notes a row again at once when its words change, and keeps one note while only its reason does', () => {
    notes.note(installed(FAILING), 1_000)
    notes.note(installed({ ...FAILING, reason: 'another reason' } as IntegrationHealth), 2_000)
    expect(asked).toHaveLength(1)
    notes.note(installed(NOT_STARTED), 3_000)
    expect(asked).toHaveLength(2)
    expect(notes.reportPath(installed(FAILING).id)).toBe('/problem/0000000000000002')
  })

  it('forgets a row that no longer fails, so no report opens about what works', () => {
    notes.note(installed(FAILING), 1_000)
    notes.sync([installed(WORKING)], 2_000)
    expect(notes.reportPath(installed(FAILING).id)).toBeUndefined()
    expect(notes.note(installed(WORKING), 3_000)).toBeUndefined()
  })

  it('is one note for a row however many of its rows the list holds, and the failing one decides', () => {
    const rows = [installed(WORKING), installed(FAILING), installed(WORKING)]
    notes.sync(rows, 1_000)
    notes.sync(rows, 2_000)
    expect(asked).toHaveLength(1)
    expect(notes.reportPath(rows[0]?.id)).toBe('/problem/0000000000000001')
  })

  it('syncs many rows: notes each failing one, and forgets only the rows it was given that work', () => {
    const a = installed(FAILING, { id: 'https://a.example#a' })
    const b = installed(NOT_STARTED, { id: 'https://b.example#b' })
    const c = builtIn(FAILING)
    notes.sync([a, b, c], 1_000)
    expect(asked).toHaveLength(3)
    notes.sync([installed(WORKING, { id: a.id })], 2_000)
    expect(notes.reportPath(a.id)).toBeUndefined()
    expect(notes.reportPath(b.id)).toBeDefined()
    expect(notes.reportPath(c.id)).toBeDefined()
  })

  it('answers only for an id it noted, never for a name someone else picked', () => {
    notes.note(installed(FAILING), 1_000)
    for (const id of ['builtin:orivon-mnemonic', '', 5, undefined, null, { id: 'https://relay.example#node' }, '0000000000000001', '/problem/0000000000000001', 'ipfs']) {
      expect(notes.reportPath(id)).toBeUndefined()
    }
  })

  it('holds no note, and says so, when diagnostics is not running or refused the note', () => {
    setProblemNoter(() => undefined)
    expect(notes.note(installed(FAILING), 1_000)).toBeUndefined()
    expect(notes.reportPath(installed(FAILING).id)).toBeUndefined()
    notes.sync([installed(FAILING)], 2_000)
    expect(notes.reportPath(installed(FAILING).id)).toBeUndefined()
  })

  it('tries again to note a failure it could not note, without waiting a minute', () => {
    setProblemNoter(() => undefined)
    notes.note(installed(FAILING), 1_000)
    setProblemNoter(() => '00000000000000aa')
    expect(notes.note(installed(FAILING), 2_000)).toBe('00000000000000aa')
  })

  it('remembers a bounded number of rows, the oldest going first', () => {
    for (let index = 0; index < 40; index += 1) notes.note(installed(FAILING, { id: `https://site${String(index)}.example#n` }), 1_000 + index)
    expect(notes.reportPath('https://site0.example#n')).toBeUndefined()
    expect(notes.reportPath('https://site39.example#n')).toBeDefined()
  })
})
