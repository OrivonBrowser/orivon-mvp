import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { rawMembers, rawRows } from '../../integrations/unread-rows.js'
import { fileText, MAX_FILE_BYTES, MAX_PAYMENTS, readFile } from '../in-progress-model.js'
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
  it('stay in the file byte for byte through every write, with the keys of the file it does not know', () => {
    const dir = dirOf()
    const unread = Array.from({ length: 12 }, (_, n) => future(n))
    const readable = JSON.stringify(JSON.parse(fileText([ended(1)])).payments[0])
    seed(dir, [...unread.slice(0, 5), readable, ...unread.slice(5)], ', "newer": { "x": [1, 2.0] }')
    const store = open(dir)
    expect(store.loaded.payments).toHaveLength(1)
    expect(store.kept()).toBe(12)
    expect(store.write([...store.loaded.payments, ended(2)])).toBe(true)
    const after = rowsOf(dir)
    expect(after.filter((text) => text.includes('"newer"'))).toEqual(unread)
    expect(JSON.parse(after.find((text) => text.includes(idOf(1))) ?? 'null')).toEqual(JSON.parse(readable))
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
    expect(store.keptKinds()).toEqual(['room', 'room', 'room'])
    expect(store.write([...store.loaded.payments, ended(99)])).toBe(true)
    expect(rowsOf(dir)).toHaveLength(MAX_PAYMENTS + 4)
    expect(open(dir).loaded.payments.at(-1)?.id).toBe(idOf(99))
  })

  it('make room for a payment that still has work to do before one that has none, whatever their order, so a refund that is due is never what is kept unread', () => {
    const dir = dirOf()
    const due = (n: number) => paymentOf({ id: idOf(n), legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    const payments = [due(0), due(1), ...Array.from({ length: MAX_PAYMENTS }, (_, n) => ended(n + 2))]
    writeFileSync(join(dir, IN_PROGRESS_FILE), fileText(payments))
    const store = open(dir)
    expect(store.loaded.payments).toHaveLength(MAX_PAYMENTS)
    expect(store.loaded.payments.slice(0, 2).map((payment) => payment.id)).toEqual([idOf(0), idOf(1)])
    expect(store.kept()).toBe(2)
    expect(store.keptNames()).toEqual([idOf(2), idOf(3)])
    expect(store.write(store.loaded.payments)).toBe(true)
    expect(rowsOf(dir)).toHaveLength(MAX_PAYMENTS + 2)
    expect(open(dir).loaded.payments.slice(0, 2).map((payment) => payment.id)).toEqual([idOf(0), idOf(1)])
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
  it('is copied under a name that is free, so an earlier copy is never written over', () => {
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

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is left as it is when no copy of it can be kept, and nothing is written over it', () => {
    const dir = dirOf()
    const text = '{"version":9'
    writeFileSync(join(dir, IN_PROGRESS_FILE), text)
    const notes: StoreProblem[] = []
    chmodSync(dir, 0o500)
    let store: ReturnType<typeof openInProgressStore>
    try {
      store = open(dir, notes)
      expect(store.blocked()).toContain('no copy of it could be kept')
      expect(store.canSetAside()).toBe(false)
      expect(store.write([ended(1)])).toBe(false)
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toEqual(['in-progress-not-copied', 'in-progress-blocked'])
  })
})

const NEWER_FILE = '{"version":9,"payments":[{"id":"a1","legs":"newer"}]}'

describe('a file of payments of a version this build does not read', () => {
  function foreign (dir: string, text = NEWER_FILE): void { writeFileSync(join(dir, IN_PROGRESS_FILE), text) }
  const copiesOf = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith(IN_PROGRESS_ASIDE_PREFIX))

  it('is not renamed aside and gone on from empty: it stays where it is, a copy is kept beside it, and the store begins nothing and writes nothing', () => {
    const dir = dirOf()
    foreign(dir)
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    expect(store.loaded).toMatchObject({ payments: [], whole: false })
    expect(store.blocked()).toContain('not one this version reads')
    expect(store.write([ended(1)])).toBe(false)
    expect(store.canSetAside()).toBe(true)
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(NEWER_FILE)
    expect(copiesOf(dir)).toHaveLength(1)
    expect(readFileSync(join(dir, copiesOf(dir)[0] as string), 'utf8')).toBe(NEWER_FILE)
    expect(notes.map((note) => note.code)).toEqual(['in-progress-foreign', 'in-progress-blocked'])
    expect(notes[0]?.summary).not.toContain(dir)
    expect(notes[0]?.summary).toContain('set it aside')
  })

  it.each([
    ['a file of another version', '{"version":2,"payments":[]}'],
    ['a file whose payments are not a list', '{"version":1,"payments":{"a":1}}'],
    ['a file that writes a member twice', `{"version":1,"payments":${JSON.stringify(JSON.parse(fileText([ended(1)])).payments)},"payments":${JSON.stringify(JSON.parse(fileText([ended(2)])).payments)}}`],
    ['a file that is not an object', '[1,2]']
  ])('stays where it is and blocks, for %s', (_name, text) => {
    const dir = dirOf()
    foreign(dir, text)
    const store = open(dir)
    expect(store.blocked()).toBeDefined()
    expect(store.write([ended(1)])).toBe(false)
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(text)
    expect(copiesOf(dir)).toHaveLength(1)
  })

  it('is blocked for a file past the size it is read at, and stays where it is without being read into memory', () => {
    const dir = dirOf()
    writeFileSync(join(dir, IN_PROGRESS_FILE), ' '.repeat(MAX_FILE_BYTES + 1))
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    expect(store.blocked()).toContain('past the size')
    expect(notes.map((note) => note.code)).toEqual(['in-progress-foreign'])
    expect(store.write([ended(1)])).toBe(false)
    expect(statSync(join(dir, IN_PROGRESS_FILE)).size).toBe(MAX_FILE_BYTES + 1)
  })

  it('is moved aside only when the person says so: the copy is the file, listed, and the store then begins and writes', () => {
    const dir = dirOf()
    foreign(dir)
    const store = open(dir)
    const result = store.setAside()
    expect(result.ok).toBe(true)
    expect(existsSync(join(dir, IN_PROGRESS_FILE))).toBe(false)
    expect(copiesOf(dir)).toHaveLength(1)
    expect(readFileSync(join(dir, copiesOf(dir)[0] as string), 'utf8')).toBe(NEWER_FILE)
    expect(store.aside()).toEqual(copiesOf(dir))
    expect(store.asideName()).toBe(copiesOf(dir)[0])
    expect(store.blocked()).toBeUndefined()
    expect(store.canSetAside()).toBe(false)
    expect(store.write([ended(1)])).toBe(true)
    expect(open(dir).loaded.payments.map((payment) => payment.id)).toEqual([idOf(1)])
    expect(readFileSync(join(dir, copiesOf(dir)[0] as string), 'utf8')).toBe(NEWER_FILE)
  })

  it('is moved aside when it is past the size, which the person may want to do too', () => {
    const dir = dirOf()
    writeFileSync(join(dir, IN_PROGRESS_FILE), ' '.repeat(MAX_FILE_BYTES + 1))
    const store = open(dir)
    expect(store.setAside().ok).toBe(true)
    expect(existsSync(join(dir, IN_PROGRESS_FILE))).toBe(false)
    expect(store.write([ended(1)])).toBe(true)
  })

  it('is not moved when it was mended meanwhile, and nothing is lost: it is read at the next start', () => {
    const dir = dirOf()
    foreign(dir)
    const store = open(dir)
    writeFileSync(join(dir, IN_PROGRESS_FILE), fileText([ended(1)]))
    expect(store.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(fileText([ended(1)]))
  })

  it('offers nothing to set aside when nothing is blocked, and when the file could not be read', () => {
    const dir = dirOf()
    const fine = open(dir)
    expect(fine.canSetAside()).toBe(false)
    expect(fine.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
    const unreadable = dirOf()
    mkdirSync(join(unreadable, IN_PROGRESS_FILE))
    expect(open(unreadable).canSetAside()).toBe(false)
  })

  it('lists the copies of the folder when asked, not as they were at the start', () => {
    const dir = dirOf()
    foreign(dir)
    const store = open(dir)
    expect(store.aside()).toHaveLength(1)
    rmSync(join(dir, copiesOf(dir)[0] as string))
    expect(store.aside()).toEqual([])
  })

  it('names the copy it keeps only once, however many times the file is opened while it stays', () => {
    const dir = dirOf()
    foreign(dir)
    open(dir)
    open(dir)
    expect(copiesOf(dir)).toHaveLength(1)
  })
})

/** A payment as the file holds it, to be given a member the way a newer build would. */
const asWritten = (id: number, held = false): Record<string, any> => JSON.parse(fileText([paymentOf({ id: idOf(id), legs: [storedLeg(held ? { state: 'broadcast', held: heldOf({ phase: 'broadcast' }) } : {})] })])).payments[0]

describe('a payment with a member this build does not know, at any depth', () => {
  it.each([
    ['of the payment', (p: Record<string, any>) => { p.topKey = 2 }],
    ['of a leg', (p: Record<string, any>) => { p.legs[0].newerLegKey = 1 }],
    ['of the quote a leg was made from', (p: Record<string, any>) => { p.legs[0].leg.quoteId = 'q-1' }],
    ['of the fee of a leg', (p: Record<string, any>) => { p.legs[0].leg.fee.sponsor = 'x' }],
    ['of the asset a leg takes', (p: Record<string, any>) => { p.legs[0].leg.from.chain = 'base' }],
    ['of the amounts a leg was prepared with', (p: Record<string, any>) => { p.legs[0].prepared.memo = 'x' }],
    ['of the state an executor holds', (p: Record<string, any>) => { p.legs[0].held.replacement = { txid: 'ab'.repeat(32), signedHex: 'cd' } }],
    ['of what an executor expects', (p: Record<string, any>) => { p.legs[0].held.expected.memo = 'x' }],
    ['of the unit of the amount', (p: Record<string, any>) => { p.unit.name = 'dollar' }]
  ])('is kept as written and read as nothing when a newer build wrote a member %s', (_name, add) => {
    const file = { version: 1, payments: [asWritten(1, true)] }
    add(file.payments[0] as Record<string, any>)
    const read = readFile(JSON.stringify(file), KNOWN)
    expect(read.payments).toEqual([])
    expect(read.layout.kept).toHaveLength(1)
    expect(JSON.parse(read.layout.kept[0]?.text ?? 'null')).toEqual(file.payments[0])
  })

  it('stays in the file with every nested member after any other payment is begun, ended or saved', () => {
    const dir = dirOf()
    const newer = asWritten(1, true)
    newer.legs[0].newerLegKey = 1
    newer.legs[0].held.replacement = { txid: 'ab'.repeat(32), signedHex: 'cd' }
    const text = JSON.stringify(newer).replace('"newerLegKey":1', '"newerLegKey": 1.0')
    seed(dir, [text, JSON.stringify(asWritten(2))])
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    expect(store.kept()).toBe(1)
    expect(store.loaded.payments.map((payment) => payment.id)).toEqual([idOf(2)])
    expect(notes.map((note) => note.code)).toEqual(['kept-records'])
    expect(store.write([...store.loaded.payments, ended(3)])).toBe(true)
    expect(store.write(store.loaded.payments)).toBe(true)
    expect(rowsOf(dir)[0]).toBe(text)
    expect(open(dir).kept()).toBe(1)
  })

  it('is never acted on: it is not among the payments the runner is given, so nothing of it is sent, refunded or retried', () => {
    const dir = dirOf()
    const newer = asWritten(1, true)
    newer.legs[0].state = 'refund-pending'
    newer.legs[0].held.phase = 'refund-pending'
    newer.legs[0].held.replacement = { txid: 'ab'.repeat(32), signedHex: 'cd' }
    seed(dir, [JSON.stringify(newer)])
    const store = open(dir)
    expect(store.loaded.payments).toEqual([])
    expect(store.kept()).toBe(1)
  })

  it('is read as before when it writes nothing this build does not know, in every shape it writes', () => {
    const full = paymentOf({
      id: idOf(5),
      deadlineAt: NOW + 600_000,
      waived: ['max-fee', 'never-custodial'],
      legs: [
        storedLeg({ leg: { ...storedLeg().leg, rate: '1.01', protocol: 'railgun', target: '0x1111111111111111111111111111111111111111' }, refund: '0x9858EfFD232B4033E47d90003D41EC34EcaEda94', state: 'refund-pending', stop: 'waiting-refund', held: heldOf({ phase: 'refund-pending', chainId: 1, nonce: 3, broadcastAt: NOW, failure: 'the swap timed out', delivered: '25000000', confirmations: { have: 1, need: 3 }, refundAfterBlock: 900_000, refundHex: '02f8bb', preimage: 'cd'.repeat(32), payout: `0x${'ab'.repeat(32)}:3` }) }),
        storedLeg({ leg: { ...storedLeg().leg, from: { code: 'BTC_0_1', asset: 'BTC' }, to: { code: 'LN_0_1', asset: 'BTC' }, mechanism: 'lightning', score: 2 }, destination: `lnbc1${'q'.repeat(300)}`, state: 'failed', stop: 'rejected' })
      ]
    })
    const read = readFile(fileText([full]), KNOWN)
    expect(read.layout.kept).toEqual([])
    expect(read.payments).toEqual([full])
  })
})

describe('a payment written with a member twice', () => {
  it('is kept unread, byte for byte, and never acted on, when the repeat is inside the record', () => {
    const dir = dirOf()
    const good = JSON.stringify(JSON.parse(fileText([ended(1)])).payments[0])
    const doubled = good.replace(/^\{/, '{"amount":"1.00",')
    const deeper = JSON.stringify(JSON.parse(fileText([ended(2)])).payments[0]).replace('"state":"failed"', '"state":"failed","state":"broadcast"')
    seed(dir, [good, doubled.replace(idOf(1), idOf(3)), deeper])
    const store = open(dir)
    expect(store.loaded.payments.map((payment) => payment.id)).toEqual([idOf(1)])
    expect(store.kept()).toBe(2)
    expect(store.keptKinds()).toEqual(['unread', 'unread'])
    expect(store.write(store.loaded.payments)).toBe(true)
    expect(rowsOf(dir)).toContain(deeper)
  })
})

describe('a file of payments that starts with a byte order mark', () => {
  it('is read as the file it is: the payments are found, nothing is set aside, and the next write has no mark', () => {
    const dir = dirOf()
    writeFileSync(join(dir, IN_PROGRESS_FILE), `\ufeff${fileText([ended(1)])}`)
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    expect(store.loaded.whole).toBe(false)
    expect(store.loaded.payments.map((payment) => payment.id)).toEqual([idOf(1)])
    expect(notes).toEqual([])
    expect(readdirSync(dir)).toEqual([IN_PROGRESS_FILE])
    expect(store.write([...store.loaded.payments, ended(2)])).toBe(true)
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8').startsWith('{')).toBe(true)
  })

  it('keeps the payments it cannot read, byte for byte, the same way', () => {
    const dir = dirOf()
    writeFileSync(join(dir, IN_PROGRESS_FILE), `\ufeff{ "version": 1, "payments": [${future(1)}] }`)
    const store = open(dir)
    expect(store.kept()).toBe(1)
    expect(store.write([ended(2)])).toBe(true)
    expect(rowsOf(dir)).toContain(future(1))
  })
})

describe('a file of payments set aside as a whole', () => {
  it('is told to a report in fixed words that name no path, and the copy it was kept as is named', () => {
    const dir = dirOf()
    writeFileSync(join(dir, IN_PROGRESS_FILE), '{"version":9')
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    expect(notes.map((note) => note.code)).toEqual(['in-progress-set-aside'])
    expect(notes[0]?.summary).not.toContain(dir)
    expect(notes[0]?.summary).toContain('copy')
    expect(store.asideName()).toBe(`${IN_PROGRESS_ASIDE_PREFIX}${String(NOW)}`)
    expect(open(dirOf()).asideName()).toBeUndefined()
  })

  it('is told when the person sets a file past the size it is read at aside, in the same fixed words', () => {
    const dir = dirOf()
    writeFileSync(join(dir, IN_PROGRESS_FILE), ' '.repeat(MAX_FILE_BYTES + 1))
    const notes: StoreProblem[] = []
    const store = open(dir, notes)
    notes.length = 0
    store.setAside()
    expect(notes.map((note) => note.code)).toEqual(['in-progress-set-aside'])
    expect(notes[0]?.summary).not.toContain('newer version reads')
  })
})

describe('the names of the payments kept', () => {
  it('are the ids they say they have, in the order of the file, and undefined for one that says none, so the person can tell them apart', () => {
    const dir = dirOf()
    seed(dir, [future(0), '5', JSON.stringify(JSON.parse(fileText([ended(1)])).payments[0]), '{"legs":[]}', future(2)])
    const store = open(dir)
    expect(store.kept()).toBe(4)
    expect(store.keptNames()).toEqual([idOf(900), undefined, undefined, idOf(902)])
  })
})
