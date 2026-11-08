import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import type { Rule } from '../../../payments/rules.js'
import { corruptCopiesOf, MAX_FILE_BYTES } from '../../integrations/stored-file.js'
import { createPaymentRulesStore, paymentRulesPath } from '../payment-rules-store.js'
import type { StoreProblem } from '../kept-file.js'

const profile = (): string => mkdtempSync(join(tmpdir(), 'orivon-payment-rules-kept-'))
const never: Rule = { kind: 'never-custodial' }
const fee: Rule = { kind: 'max-fee', limit: '4.50', unit: 'USD' }
/** What stands for the rules of a type this version cannot read: it breaks every route of the type, and only the person setting it aside for one payment lifts it. */
const UNREAD: Rule = { kind: 'unread' }
const IN_DOUBT = { ethereum: [UNREAD], 'bitcoin-onchain': [UNREAD], lightning: [UNREAD] }

function write (userData: string, text: string): string {
  mkdirSync(join(userData, 'payments'), { recursive: true })
  writeFileSync(paymentRulesPath(userData), text)
  return paymentRulesPath(userData)
}

function open (userData: string, notes: StoreProblem[] = []): ReturnType<typeof createPaymentRulesStore> {
  return createPaymentRulesStore({ path: paymentRulesPath(userData), log: () => {}, noteProblem: (problem) => { notes.push(problem) } })
}

const copiesOf = (userData: string): string[] => readdirSync(join(userData, 'payments')).filter((name) => name.startsWith('rules.json.corrupt'))

const fileOf = (userData: string): { version: number, rules: Record<string, unknown> } & Record<string, unknown> => JSON.parse(readFileSync(paymentRulesPath(userData), 'utf8'))

describe('the rules a build cannot read', () => {
  it('stay in the file as written through a change of another rule, with the keys of the file, and are never read as rules', () => {
    const userData = profile()
    const future = '{ "kind": "max-slippage",  "limit": 0.50 }'
    const broken = '{"kind":"max-fee","limit":"0","unit":"USD"}'
    const path = write(userData, `{ "version": 1, "note": [1, 2.0], "rules": { "ethereum": [ ${future}, {"kind":"never-custodial"}, ${broken} ], "solana": [ {"kind":"never-custodial"} ], "lightning": "no" } }`)
    const store = open(userData)
    expect(store.rules()).toEqual({ ethereum: [never, UNREAD], 'bitcoin-onchain': [UNREAD], lightning: [UNREAD] })
    expect(store.set('bitcoin-onchain', 'max-fee', fee)).toBe('saved')
    const text = readFileSync(path, 'utf8')
    for (const kept of [future, broken, '"solana":[ {"kind":"never-custodial"} ]', '"lightning":"no"', '"note":[1, 2.0]']) expect(text).toContain(kept)
    expect(open(userData).rules()).toEqual({ ethereum: [never, UNREAD], 'bitcoin-onchain': [fee, UNREAD], lightning: [UNREAD] })
  })

  it('keep a second rule of a kind, which does not hold while the first does, and a rule set or cleared for the kind takes the second with it', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"4.50","unit":"USD"},{"kind":"max-fee","limit":"9","unit":"USD"}],"lightning":[]}}')
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([fee, UNREAD])
    store.set('lightning', 'never-custodial', never)
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toContain('"9"')
    expect(store.set('ethereum', 'max-fee', undefined, true)).toBe('saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).not.toContain('"9"')
    expect(open(userData).rules().ethereum).toEqual([])
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"4.50","unit":"USD"},{"kind":"max-fee","limit":"9","unit":"USD"}]}}')
    const again = open(userData)
    expect(again.set('ethereum', 'max-fee', { kind: 'max-fee', limit: '2', unit: 'USD' }, true)).toBe('saved')
    expect(open(userData).rules().ethereum).toEqual([{ kind: 'max-fee', limit: '2', unit: 'USD' }])
    expect(fileOf(userData).rules['ethereum']).toHaveLength(1)
  })

  it('lose the one that names the kind in a form this build cannot read when the kind is set, and keep the one that names a kind it does not know', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"1e3","unit":"USD"},{"kind":"max-slippage","limit":"1"}]}}')
    const store = open(userData)
    expect(store.set('ethereum', 'max-fee', fee, true)).toBe('saved')
    expect(fileOf(userData).rules['ethereum']).toEqual([{ kind: 'max-slippage', limit: '1' }, fee].sort((a) => a.kind === 'max-fee' ? 1 : -1))
  })

  it('keep a rule that has a member this version does not know whole and unread, as written, until the rule is chosen anew', () => {
    const userData = profile()
    const per = '{"kind":"max-fee","limit":"4.50","unit":"USD","per":{"day": 1.0}}'
    write(userData, `{"version":1,"rules":{"ethereum":[${per}]}}`)
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([UNREAD])
    store.set('lightning', 'never-custodial', never)
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toContain(per)
    expect(store.set('ethereum', 'max-fee', { kind: 'max-fee', limit: '5', unit: 'USD' }, true)).toBe('saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).not.toContain('"per"')
    expect(open(userData).rules().ethereum).toEqual([{ kind: 'max-fee', limit: '5', unit: 'USD' }])
  })

  it('are kept however many there are, since the size of the file is what bounds it', () => {
    const userData = profile()
    const many = Array.from({ length: 800 }, (_, n) => `{"kind":"future-${String(n)}"}`)
    write(userData, `{"version":1,"rules":{"ethereum":[${many.join(',')}]}}`)
    const store = open(userData)
    store.set('ethereum', 'never-custodial', never)
    expect((fileOf(userData).rules['ethereum'] as unknown[]).length).toBe(801)
    expect(open(userData).rules().ethereum).toEqual([never, UNREAD])
  })

  it('replace a type that holds no list only when a rule is set for that type, and a clear changes nothing of it', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"lightning":{"newer":true}}}')
    const store = open(userData)
    expect(store.set('lightning', 'never-custodial', undefined)).toBe('saved')
    expect(readFileSync(paymentRulesPath(userData), 'utf8')).toContain('"lightning":{"newer":true}')
    expect(store.set('lightning', 'never-custodial', never, true)).toBe('saved')
    expect(fileOf(userData).rules['lightning']).toEqual([never])
  })

  it('tell a report how many records the file keeps in fixed words that name no path, and a file with none tells nothing', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"nope"},{"kind":"never-custodial"}],"monero":[]}}')
    const notes: StoreProblem[] = []
    open(userData, notes)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ code: 'kept-records' })
    expect(notes[0]?.summary).toContain('2 records')
    expect(notes[0]?.summary).not.toContain(userData)
    const quiet: StoreProblem[] = []
    open(profile(), quiet).set('ethereum', 'never-custodial', never)
    expect(quiet).toEqual([])
  })

  it('refuse a change that would pass the size the file is read at, say so, and drop nothing', () => {
    const userData = profile()
    const head = '{"version":1,"rules":{"ethereum":[{"kind":"future","pad":"'
    const tail = '"}]}}'
    const text = `${head}${'x'.repeat(MAX_FILE_BYTES - 40 - head.length - tail.length)}${tail}`
    const path = write(userData, text)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    notes.length = 0
    expect(store.set('lightning', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toEqual(['rules-full'])
  })
})

describe('a rule this version cannot read', () => {
  const bytesOf = (userData: string): string => readFileSync(paymentRulesPath(userData), 'utf8')

  it.each([
    ['a type kept as written (it holds no list, so it may hold a never-custodial rule)', '{"version":1,"rules":{"ethereum":{"never-custodial":true},"lightning":[]}}', 'ethereum', 'prefer-lightning', { kind: 'prefer-lightning' }, { rules: 0, typeKept: true }],
    ['a rule of the same kind in a form it cannot read', '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial","except":["x"]}]}}', 'ethereum', 'never-custodial', { kind: 'never-custodial' }, { rules: 1, typeKept: false }],
    ['a second rule of the kind, which a clear would take with it', '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"4.50","unit":"USD"},{"kind":"max-fee","limit":"9","unit":"USD"}]}}', 'ethereum', 'max-fee', undefined, { rules: 1, typeKept: false }]
  ])('is not replaced by a choice until the person says so: %s', (_name, text, type, kind, rule, taken) => {
    const userData = profile()
    write(userData, text)
    const store = open(userData)
    const before = bytesOf(userData)
    expect(store.replaces(type as 'ethereum', kind as 'max-fee', rule === undefined)).toEqual(taken)
    expect(store.set(type as 'ethereum', kind as 'max-fee', rule)).toBe('replaces-unread')
    expect(bytesOf(userData)).toBe(before)
    expect(open(userData).rules()).toEqual(store.rules())
    expect(store.rules()[type as 'ethereum'].at(-1)).toEqual(UNREAD)
    expect(store.set(type as 'ethereum', kind as 'max-fee', rule, true)).toBe('saved')
    expect(bytesOf(userData)).not.toBe(before)
  })

  it('does not ask for a choice that replaces nothing it cannot read: another kind in a type that keeps a list, and a clear of a type kept as written', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial","except":["x"]}],"lightning":{"newer":true}}}')
    const store = open(userData)
    expect(store.replaces('ethereum', 'prefer-lightning', false)).toEqual({ rules: 0, typeKept: false })
    expect(store.set('ethereum', 'prefer-lightning', { kind: 'prefer-lightning' })).toBe('saved')
    expect(bytesOf(userData)).toContain('"except":["x"]')
    expect(store.rules().ethereum).toEqual([{ kind: 'prefer-lightning' }, UNREAD])
    expect(store.set('lightning', 'never-custodial', undefined)).toBe('saved')
    expect(bytesOf(userData)).toContain('"lightning":{"newer":true}')
  })
})

describe('a rules file that cannot be understood as a whole', () => {
  it('whose rules are in a form that is no object is left as it is: every type is in doubt, none is changed, and a report says so', () => {
    const userData = profile()
    const text = '{"version":1,"rules":[{"type":"ethereum","kind":"never-custodial"}]}'
    const path = write(userData, text)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toContain('blocked')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('that cannot be read or copied is left as it is, and a change answers not-saved and is noted', () => {
    const userData = profile()
    const path = write(userData, '{ not json')
    const dir = join(userData, 'payments')
    const notes: StoreProblem[] = []
    chmodSync(dir, 0o500)
    try {
      const store = open(userData, notes)
      expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
    expect(notes.map((note) => note.code)).toContain('blocked')
  })
})

describe('a type whose rules this version cannot all read', () => {
  const doubtful: [string, string][] = [
    ['a rule of a kind it does not know', '[{"kind":"max-slippage","limit":"1"}]'],
    ['a rule that does not hold', '[{"kind":"max-fee","limit":"0","unit":"USD"}]'],
    ['a limit that a newer version wrote as a number', '[{"kind":"max-fee","limit":2.5,"unit":"USD"}]'],
    ['a list of 40 facilitators, more than a rule holds', `[{"kind":"only-facilitators","ids":[${Array.from({ length: 40 }, (_, n) => `"id-${String(n)}"`).join(',')}]}]`],
    ['a second rule of a kind', '[{"kind":"never-custodial"},{"kind":"never-custodial"}]'],
    ['a rule with a member it does not know', '[{"kind":"never-custodial","except":["x"]}]'],
    ['an element that is no rule', '[5]'],
    ['a member that holds no list', '"later"']
  ]

  it.each(doubtful)('is in doubt, for that type alone, with %s: an opaque rule breaks every route of it', (_name, list) => {
    const userData = profile()
    write(userData, `{"version":1,"rules":{"ethereum":${list}}}`)
    const rules = open(userData).rules()
    expect(rules.ethereum.at(-1)).toEqual(UNREAD)
    expect(rules['bitcoin-onchain']).toEqual([])
    expect(rules.lightning).toEqual([])
  })

  it('keeps the rules it reads in force beside the opaque rule, and the opaque rule is the last of the type', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"lightning":[{"kind":"max-slippage"},{"kind":"never-custodial"}]}}')
    expect(open(userData).rules().lightning).toEqual([never, UNREAD])
  })

  it('is no doubt when the file keeps only a type it has no payments for, which no route of this version can break', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"solana":[{"kind":"never-custodial"}],"ethereum":[{"kind":"never-custodial"}]}}')
    expect(open(userData).rules()).toEqual({ ...NO_RULES, ethereum: [never] })
  })

  it('is in doubt for every type when the file has a member beside its rules that this version does not know, which may be a rule for all', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{},"everywhere":{"kind":"max-fee","limit":"1"}}')
    expect(open(userData).rules()).toEqual(IN_DOUBT)
  })

  it('is lifted from the type only when the person sets or clears the kind the kept rule names, and only if nothing else is kept in it', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"max-fee","limit":"1e3","unit":"USD"}],"lightning":[{"kind":"max-fee","limit":"1e3","unit":"USD"},{"kind":"later"}]}}')
    const store = open(userData)
    expect(store.rules().ethereum).toEqual([UNREAD])
    expect(store.set('ethereum', 'max-fee', fee, true)).toBe('saved')
    expect(store.rules().ethereum).toEqual([fee])
    expect(store.set('lightning', 'max-fee', fee, true)).toBe('saved')
    expect(store.rules().lightning).toEqual([fee, UNREAD])
    expect(open(userData).rules()).toEqual({ ethereum: [fee], 'bitcoin-onchain': [], lightning: [fee, UNREAD] })
  })

  it('cannot be set by a page: the opaque rule is no kind a person can choose', () => {
    const userData = profile()
    const store = open(userData)
    expect(store.set('ethereum', 'unread', { kind: 'unread' })).toBe('invalid')
    expect(store.rules()).toEqual(NO_RULES)
  })

  it('says, for the rules page, how many of each type are kept unread, and whether the whole file is in doubt', () => {
    const userData = profile()
    write(userData, '{"version":1,"rules":{"ethereum":[{"kind":"later"},{"kind":"later-still"}],"lightning":"x"}}')
    expect(open(userData).unread()).toEqual({ whole: false, canSetAside: false, copied: false, aside: [], kept: { ethereum: 2, 'bitcoin-onchain': 0, lightning: 1 } })
    expect(open(profile()).unread()).toEqual({ whole: false, canSetAside: false, copied: false, aside: [], kept: { ethereum: 0, 'bitcoin-onchain': 0, lightning: 0 } })
    const everywhere = profile()
    write(everywhere, '{"version":1,"rules":{},"more":1}')
    expect(open(everywhere).unread().whole).toBe(true)
  })
})

describe('a rules file that writes a member twice', () => {
  it.each([
    ['the rules', '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}]},"rules":{"lightning":[]}}'],
    ['a type', '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}],"ethereum":[]}}']
  ])('is left as it is when it does, since the earlier %s would be gone at the next change: every type is in doubt, and nothing is written', (_name, text) => {
    const userData = profile()
    const path = write(userData, text)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.set('lightning', 'never-custodial', never)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(text)
    expect(notes.map((note) => note.code)).toContain('blocked')
    expect(copiesOf(userData)).toHaveLength(1)
    expect(store.unread()).toMatchObject({ whole: true, canSetAside: true })
  })
})

describe('a rules file that starts with a byte order mark', () => {
  it('is read as the file it is: its rules are in force, nothing is set aside, and the next change writes no mark', () => {
    const userData = profile()
    const path = write(userData, `\ufeff{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}]}}`)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [never] })
    expect(notes).toEqual([])
    expect(copiesOf(userData)).toEqual([])
    expect(store.set('lightning', 'never-custodial', never)).toBe('saved')
    expect(readFileSync(path, 'utf8').startsWith('{')).toBe(true)
  })
})

describe('a rules file that is no JSON at all', () => {
  it('is copied, the copy read back, and the store starts with no rules and takes a change: the file is the person\'s to mend, the copy keeps its bytes', () => {
    const userData = profile()
    const path = write(userData, '{ not json')
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(readFileSync(join(userData, 'payments', copiesOf(userData)[0] as string), 'utf8')).toBe('{ not json')
    expect(corruptCopiesOf(path).map((copy) => basename(copy))).toEqual(copiesOf(userData))
    expect(store.rules()).toEqual(NO_RULES)
    expect(store.unread()).toMatchObject({ whole: false, canSetAside: false })
    expect(store.unread().aside).toEqual(copiesOf(userData))
    expect(notes.map((note) => note.code)).toEqual(['set-aside'])
    expect(notes[0]?.summary).not.toContain(userData)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('saved')
    expect(open(userData).rules()).toEqual({ ...NO_RULES, ethereum: [never] })
    expect(readFileSync(path, 'utf8')).toContain('never-custodial')
    expect(readFileSync(join(userData, 'payments', copiesOf(userData)[0] as string), 'utf8')).toBe('{ not json')
  })
})

describe('a rules file this version does not read', () => {
  const NEWER = '{"version":2,"rules":{"ethereum":[{"kind":"never-custodial"}]}}'

  it('stays blocked: no rule changes, nothing is written, every type holds the opaque rule, and a copy is kept beside the file', () => {
    const userData = profile()
    const path = write(userData, NEWER)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    expect(store.set('lightning', 'max-fee', fee)).toBe('not-saved')
    expect(readFileSync(path, 'utf8')).toBe(NEWER)
    expect(copiesOf(userData)).toHaveLength(1)
    expect(readFileSync(join(userData, 'payments', copiesOf(userData)[0] as string), 'utf8')).toBe(NEWER)
    expect(store.unread()).toMatchObject({ whole: true, canSetAside: true, copied: true })
    expect(notes.map((note) => note.code)).toContain('blocked')
    expect(notes[0]?.summary).toContain('version or a form this build does not read')
    expect(notes[0]?.summary).toContain('left as it is')
    expect(notes[0]?.summary).toContain('opaque rule')
    expect(notes[0]).toMatchObject({ code: 'blocked', detail: 'rules.json' })
    expect(open(userData).rules()).toEqual(IN_DOUBT)
  })

  it('is moved aside when the person says so: the copy is the file, listed, and the rules then start empty and take changes', () => {
    const userData = profile()
    const path = write(userData, NEWER)
    const store = open(userData)
    const result = store.setAside()
    expect(result.ok).toBe(true)
    expect(existsSync(path)).toBe(false)
    expect(copiesOf(userData)).toHaveLength(1)
    expect(readFileSync(join(userData, 'payments', copiesOf(userData)[0] as string), 'utf8')).toBe(NEWER)
    expect(store.rules()).toEqual(NO_RULES)
    expect(store.unread()).toMatchObject({ whole: false, canSetAside: false, aside: copiesOf(userData) })
    expect(store.set('ethereum', 'max-fee', fee)).toBe('saved')
    expect(open(userData).rules()).toEqual({ ...NO_RULES, ethereum: [fee] })
    expect(readFileSync(join(userData, 'payments', copiesOf(userData)[0] as string), 'utf8')).toBe(NEWER)
  })

  it('is set aside when it is past the size it is read at too, and is never read into memory', () => {
    const userData = profile()
    const path = write(userData, ' '.repeat(MAX_FILE_BYTES + 1))
    const store = open(userData)
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.unread().canSetAside).toBe(true)
    expect(store.setAside().ok).toBe(true)
    expect(existsSync(path)).toBe(false)
    expect(store.rules()).toEqual(NO_RULES)
  })

  it('that could not be copied is moved to a name of its own when the person says so, and this store then takes changes, while a store opened after it in the run leaves the file alone', () => {
    const userData = profile()
    const path = write(userData, NEWER)
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    const store = open(userData)
    expect(store.rules()).toEqual(IN_DOUBT)
    expect(store.unread()).toMatchObject({ canSetAside: true, copied: false })
    expect(store.unread().aside).not.toEqual([])
    const result = store.setAside()
    expect(result.ok && result.copy.startsWith('rules.json.unreadable-')).toBe(true)
    expect(readFileSync(join(userData, 'payments', result.ok ? result.copy : ''), 'utf8')).toBe(NEWER)
    expect(store.set('ethereum', 'never-custodial', never)).toBe('saved')
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [never] })
    expect(open(userData).set('lightning', 'never-custodial', never)).toBe('not-saved')
  })

  it('is not moved when it was mended meanwhile: it is taken up as it now is, and nothing is lost', () => {
    const userData = profile()
    const path = write(userData, NEWER)
    const store = open(userData)
    writeFileSync(path, '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}]}}')
    expect(store.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(readFileSync(path, 'utf8')).toContain('never-custodial')
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [never] })
  })

  it('has nothing to set aside when the file reads, and none when it could not be read at all', () => {
    const fine = open(profile())
    expect(fine.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
    const userData = profile()
    mkdirSync(paymentRulesPath(userData), { recursive: true })
    const stuck = open(userData)
    expect(stuck.rules()).toEqual(IN_DOUBT)
    expect(stuck.unread().canSetAside).toBe(false)
    expect(stuck.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
  })

  it('lists the copies of the folder when asked, not as they were at the start', () => {
    const userData = profile()
    write(userData, NEWER)
    const store = open(userData)
    expect(store.unread().aside).toHaveLength(1)
    rmSync(join(userData, 'payments', copiesOf(userData)[0] as string))
    expect(store.unread().aside).toEqual([])
  })
})

describe('a rules file with a member beside its rules that this version does not know', () => {
  const BESIDE = '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}]},"everywhere":{"kind":"max-fee","limit":"1"}}'

  it('tells a report, in fixed words that name no path, and offers the person to set it aside', () => {
    const userData = profile()
    write(userData, BESIDE)
    const notes: StoreProblem[] = []
    const store = open(userData, notes)
    expect(store.unread()).toMatchObject({ whole: true, canSetAside: true })
    expect(notes.map((note) => note.code)).toEqual(['member-beside-rules'])
    expect(notes[0]?.summary).not.toContain(userData)
    expect(notes[0]?.summary).toContain('every route')
  })

  it('says no copy of it was made, also while copies of other files are kept beside it', () => {
    const userData = profile()
    write(userData, BESIDE)
    const other = join(userData, 'payments', 'rules.json.corrupt')
    writeFileSync(other, '{"version":2,"rules":{}}')
    expect(open(userData).unread()).toMatchObject({ whole: true, canSetAside: true, copied: false, aside: ['rules.json.corrupt'] })
  })

  it('is moved aside when the person says so: the file keeps the rules it holds under a name of its own, and the rules start empty and take changes', () => {
    const userData = profile()
    const path = write(userData, BESIDE)
    const store = open(userData)
    expect(store.rules().lightning).toEqual([UNREAD])
    const result = store.setAside()
    expect(result.ok && result.copy.startsWith('rules.json.unreadable-')).toBe(true)
    expect(existsSync(path)).toBe(false)
    expect(readFileSync(join(userData, 'payments', result.ok ? result.copy : ''), 'utf8')).toBe(BESIDE)
    expect(store.rules()).toEqual(NO_RULES)
    expect(store.unread()).toMatchObject({ whole: false, canSetAside: false })
    expect(store.set('ethereum', 'max-fee', fee)).toBe('saved')
    expect(open(userData).rules()).toEqual({ ...NO_RULES, ethereum: [fee] })
    expect(readFileSync(join(userData, 'payments', result.ok ? result.copy : ''), 'utf8')).toBe(BESIDE)
  })

  it('is not moved when it was mended meanwhile: it is taken up as it now is, and nothing is lost', () => {
    const userData = profile()
    const path = write(userData, BESIDE)
    const store = open(userData)
    writeFileSync(path, '{"version":1,"rules":{"ethereum":[{"kind":"never-custodial"}]}}')
    expect(store.setAside()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(readFileSync(path, 'utf8')).toContain('never-custodial')
    expect(store.rules()).toEqual({ ...NO_RULES, ethereum: [never] })
    expect(store.unread()).toMatchObject({ whole: false, canSetAside: false })
  })

  it('stays where it is when the file is gone or cannot be read at the moment of the choice', () => {
    const userData = profile()
    const path = write(userData, BESIDE)
    const store = open(userData)
    rmSync(path)
    expect(store.setAside()).toEqual({ ok: false, reason: 'not-moved' })
    expect(store.unread().canSetAside).toBe(true)
  })
})

describe('a rules file that can be neither read nor copied', () => {
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('puts every type in doubt and writes nothing, so no route of any type is payable without the person setting the rule aside for a payment', () => {
    const userData = profile()
    const path = write(userData, '{ not json')
    const dir = join(userData, 'payments')
    chmodSync(dir, 0o500)
    try {
      const store = open(userData)
      expect(store.rules()).toEqual(IN_DOUBT)
      expect(store.unread().whole).toBe(true)
      expect(store.set('ethereum', 'never-custodial', never)).toBe('not-saved')
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(readFileSync(path, 'utf8')).toBe('{ not json')
  })
})
