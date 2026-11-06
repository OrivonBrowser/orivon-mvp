import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { rawMembers, rawRows } from '../../integrations/unread-rows.js'
import { fileText, MAX_FILE_BYTES, MAX_PAYMENTS } from '../in-progress-model.js'
import { IN_PROGRESS_ASIDE_PREFIX, IN_PROGRESS_FILE, openInProgressStore } from '../in-progress-store.js'
import type { StoreProblem } from '../kept-file.js'
import { heldOf, NOW, paymentOf, storedLeg } from './payments-fixture.js'

const KNOWN = new Set(['fake'])
const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-in-progress-kept-'))
const idOf = (n: number): string => n.toString(16).padStart(16, '0')
const ended = (n: number) => paymentOf({ id: idOf(n), legs: [storedLeg({ state: 'failed', stop: 'rejected' })] })
/** A payment a newer build wrote, spelled so that writing it again from what was parsed would change its bytes. */
const future = (n: number): string => `{ "id": "${idOf(900 + n)}",  "legs": "newer", "amount": 25.00 , "extra": [ 1.0 ] }`

function open (dir: string, notes: StoreProblem[] = [], executors = KNOWN): ReturnType<typeof openInProgressStore> {
  return openInProgressStore({ dir, knownExecutors: executors, now: () => NOW, log: () => {}, noteProblem: (problem) => { notes.push(problem) } })
}

const rowsOf = (dir: string): string[] => rawRows(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'), 'payments') ?? []

function seed (dir: string, rows: readonly string[], top = ''): void {
  writeFileSync(join(dir, IN_PROGRESS_FILE), `{ "version": 1, "payments": [${rows.join(',\n ')}]${top} }`)
}

describe('the payments in progress a build cannot read', () => {
  it('stay in the file byte for byte through every write, with the keys of the file and of a payment it does not know', () => {
    const dir = dirOf()
    const unread = Array.from({ length: 12 }, (_, n) => future(n))
    const readable = JSON.stringify({ ...JSON.parse(fileText([ended(1)])).payments[0], note: { a: 2.0 } }).replace('"note":{"a":2}', '"note":{"a": 2.0}')
    seed(dir, [...unread.slice(0, 5), readable, ...unread.slice(5)], ', "newer": { "x": [1, 2.0] }')
    const store = open(dir)
    expect(store.loaded.payments).toHaveLength(1)
    expect(store.kept()).toBe(12)
    expect(store.write([...store.loaded.payments, ended(2)])).toBe(true)
    const after = rowsOf(dir)
    expect(after.filter((text) => text.includes('"newer"'))).toEqual(unread)
    expect(after.find((text) => text.includes(idOf(1)))).toContain('"note":{"a": 2.0}')
    expect(rawMembers(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))?.find((member) => member.key === 'newer')?.member).toBe('"newer":{ "x": [1, 2.0] }')
    expect(open(dir).kept()).toBe(12)
  })

  it('are kept however many there are, and a payment whose executor this build does not have is one of them, read again when it has it', () => {
    const dir = dirOf()
    const many = Array.from({ length: 300 }, (_, n) => future(n))
    const foreign = fileText([paymentOf({ id: idOf(7), legs: [storedLeg({ state: 'broadcast', held: heldOf({ executor: 'other' }) })] })])
    seed(dir, [...many, JSON.stringify(JSON.parse(foreign).payments[0])])
    const store = open(dir)
    expect(store.kept()).toBe(301)
    expect(store.loaded.payments).toEqual([])
    expect(store.write(store.loaded.payments)).toBe(true)
    expect(rowsOf(dir).filter((text) => text.includes('"newer"'))).toEqual(many)
    expect(rowsOf(dir)).toHaveLength(301)
    const knowing = open(dir, [], new Set(['fake', 'other']))
    expect(knowing.kept()).toBe(300)
    expect(knowing.loaded.payments.map((payment) => payment.id)).toEqual([idOf(7)])
  })

  it('keep the oldest payments past the room, and read the newest, as the file is read at every start', () => {
    const dir = dirOf()
    const payments = Array.from({ length: MAX_PAYMENTS + 3 }, (_, n) => ended(n))
    writeFileSync(join(dir, IN_PROGRESS_FILE), fileText(payments))
    const store = open(dir)
    expect(store.loaded.payments.map((payment) => payment.id)).toEqual(payments.slice(3).map((payment) => payment.id))
    expect(store.kept()).toBe(3)
    expect(store.write([...store.loaded.payments, ended(99)])).toBe(true)
    expect(rowsOf(dir)).toHaveLength(MAX_PAYMENTS + 4)
    expect(open(dir).loaded.payments.at(-1)?.id).toBe(idOf(99))
  })

  it('keep a second payment with an id, and take it with that payment when it goes, so a restart does not bring it back', () => {
    const dir = dirOf()
    const first = ended(1)
    const repeat = JSON.stringify({ ...JSON.parse(fileText([first])).payments[0], amount: '99.00' })
    seed(dir, [JSON.stringify(JSON.parse(fileText([first])).payments[0]), repeat, JSON.stringify(JSON.parse(fileText([ended(2)])).payments[0])])
    const store = open(dir)
    expect(store.loaded.payments.map((payment) => payment.id)).toEqual([idOf(1), idOf(2)])
    expect(store.kept()).toBe(1)
    expect(store.write(store.loaded.payments)).toBe(true)
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toContain('99.00')
    expect(store.write(store.loaded.payments.filter((payment) => payment.id !== idOf(1)))).toBe(true)
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).not.toContain('99.00')
    const again = open(dir)
    expect(again.loaded.payments.map((payment) => payment.id)).toEqual([idOf(2)])
    expect(again.kept()).toBe(0)
  })

  it('go one at a time when the person dismisses them, and nothing else goes', () => {
    const dir = dirOf()
    seed(dir, [future(0), JSON.stringify(JSON.parse(fileText([ended(1)])).payments[0]), future(1), future(2)])
    const store = open(dir)
    expect(store.dismissKept(5, store.loaded.payments)).toBe(false)
    expect(store.dismissKept(1, store.loaded.payments)).toBe(true)
    expect(rowsOf(dir).filter((text) => text.includes('"newer"'))).toEqual([future(0), future(2)])
    expect(rowsOf(dir)).toHaveLength(3)
    expect(store.kept()).toBe(2)
  })

  it('include the records an earlier version kept as text, which join the list and are not written as a list of their own again', () => {
    const dir = dirOf()
    const text = future(4)
    writeFileSync(join(dir, IN_PROGRESS_FILE), JSON.stringify({ version: 1, payments: JSON.parse(fileText([ended(1)])).payments, unreadable: [text, '{"cut":"in the mid'] }))
    const store = open(dir)
    expect(store.kept()).toBe(2)
    expect(store.write(store.loaded.payments)).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))).not.toHaveProperty('unreadable')
    expect(rowsOf(dir).slice(1)).toEqual([text, JSON.stringify('{"cut":"in the mid')])
    expect(open(dir).kept()).toBe(2)
  })

  it('tell a report how many the file keeps, in fixed words that name no path, and a file with none tells nothing', () => {
    const dir = dirOf()
    seed(dir, [future(0), future(1), future(2)])
    const notes: StoreProblem[] = []
    open(dir, notes)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ code: 'kept-records' })
    expect(notes[0]?.summary).toContain('3 records')
    expect(notes[0]?.summary).not.toContain(dir)
    const quiet: StoreProblem[] = []
    open(dirOf(), quiet).write([ended(1)])
    expect(quiet).toEqual([])
  })

  it('make a write that would pass the size the file is read at fail, say so, and drop nothing', () => {
    const dir = dirOf()
    const head = '{"version":1,"payments":[{"id":"future","pad":"'
    const tail = '"}]}'
    const text = `${head}${'x'.repeat(MAX_FILE_BYTES - 200 - head.length - tail.length)}${tail}`
    writeFileSync(join(dir, IN_PROGRESS_FILE), text)
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    notes.length = 0
    expect(store.write([ended(1)])).toBe(false)
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toEqual(['in-progress-full'])
    expect(store.kept()).toBe(1)
  })
})

describe('a file of payments in progress that cannot be read as a whole', () => {
  it('is set aside under a name that is free, so an earlier copy is never written over', () => {
    const dir = dirOf()
    writeFileSync(join(dir, `${IN_PROGRESS_ASIDE_PREFIX}${String(NOW)}`), 'the first copy')
    writeFileSync(join(dir, IN_PROGRESS_FILE), '{"version":9')
    expect(open(dir).loaded.whole).toBe(true)
    const copies = readdirSync(dir).filter((name) => name.startsWith(IN_PROGRESS_ASIDE_PREFIX)).sort()
    expect(copies).toHaveLength(2)
    expect(readFileSync(join(dir, copies[0] as string), 'utf8')).toBe('the first copy')
    expect(readFileSync(join(dir, copies[1] as string), 'utf8')).toBe('{"version":9')
  })

  it('is left as it is when it cannot be read, since it is not known what it holds: nothing is written over it, and a report says so', () => {
    const dir = dirOf()
    mkdirSync(join(dir, IN_PROGRESS_FILE))
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    expect(store.blocked()).toContain('could not be read')
    expect(store.write([ended(1)])).toBe(false)
    expect(notes.map((note) => note.code)).toEqual(['in-progress-unreadable', 'in-progress-blocked'])
    expect(notes[0]?.summary).not.toContain(dir)
    expect(readdirSync(dir)).toEqual([IN_PROGRESS_FILE])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is left as it is when it cannot be set aside, and nothing is written over it', () => {
    const dir = dirOf()
    const text = '{"version":9'
    writeFileSync(join(dir, IN_PROGRESS_FILE), text)
    const notes: StoreProblem[] = []
    chmodSync(dir, 0o500)
    let store: ReturnType<typeof openInProgressStore>
    try {
      store = open(dir, notes)
      expect(store.blocked()).toContain('could not be set aside')
      expect(store.write([ended(1)])).toBe(false)
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toContain('in-progress-not-set-aside')
  })
})
