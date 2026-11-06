import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { KEYSTORE_FILE, MAX_ACCOUNTS } from '../keystore.js'

const MAX_FILE_BYTES = 1024 * 1024
import { PHRASE_A, PHRASE_B, keystoreText, make, sealedBytes, walletFiles } from './keystore-support.js'
import type { Made } from './keystore-support.js'

/** A record a newer build or a hand edit could have left: spaced, numbered and keyed as JSON.stringify never writes it. */
const UNREAD = '{ "id": "future",  "label": "Newer", "createdAt": 1.0, "words": 36, "backedUp": false, "sealed": "AAAA", "kdf": "v2", "big": 12345678901234567890, "s": "\\u00e9" }'
const NOT_AN_OBJECT = '"a stray text"'

const idsOf = (walletDir: string): string[] => (JSON.parse(keystoreText(walletDir)) as { accounts: Array<{ id?: unknown }> }).accounts.map((account) => String(account.id))

/** A profile whose keystore holds two accounts, `One` and `Two`, with each text of `between` put at its index in the list as the file has it. */
async function profileWith (...between: Array<readonly [number, string]>): Promise<{ readonly made: Made, readonly ids: readonly string[] }> {
  const made = make()
  await made.keystore.create({ label: 'One' })
  await made.keystore.importPhrase({ phrase: PHRASE_B, label: 'Two' })
  const stored = (JSON.parse(keystoreText(made.walletDir)) as { accounts: unknown[] }).accounts.map((account) => JSON.stringify(account))
  for (const [index, text] of between) stored.splice(index, 0, text)
  writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,\n "accounts":[${stored.join(',\n  ')}]}`)
  return { made, ids: made.keystore.list().map((account) => account.id) }
}

const reopen = async (made: Made): Promise<Made> => {
  const again = make({ dir: made.dir, keyring: made.keyring })
  expect(await again.keystore.open()).toBe('existing')
  return again
}

describe('a keystore record this build cannot read', () => {
  it('is in the file byte for byte after a readable account is changed and saved', async () => {
    const { made, ids } = await profileWith([1, UNREAD])
    const again = await reopen(made)
    expect(again.keystore.list().map((account) => account.id)).toEqual(ids)
    expect((await again.keystore.rename(ids[0] ?? '', 'Renamed')).ok).toBe(true)
    expect(keystoreText(made.walletDir)).toContain(UNREAD)
    expect(idsOf(made.walletDir)).toEqual([ids[0], 'future', ids[1]])
    expect((await reopen(again)).keystore.list()[0]?.label).toBe('Renamed')
  })

  it('stays through a backed-up mark, a removal, an account added and a re-seal, each in its place', async () => {
    const { made, ids } = await profileWith([0, NOT_AN_OBJECT], [2, UNREAD])
    const again = await reopen(made)
    await again.keystore.markBackedUp(ids[1] ?? '')
    expect(keystoreText(made.walletDir)).toContain(NOT_AN_OBJECT)
    expect(keystoreText(made.walletDir)).toContain(UNREAD)
    await again.keystore.remove(ids[0] ?? '')
    const text = keystoreText(made.walletDir)
    expect(idsOf(made.walletDir)).toHaveLength(3)
    expect(text.indexOf(NOT_AN_OBJECT)).toBeLessThan(text.indexOf(UNREAD))
    expect(text.indexOf(UNREAD)).toBeLessThan(text.indexOf(ids[1] ?? ''))
    const added = await again.keystore.create({ label: 'Three' })
    expect(added.ok).toBe(true)
    expect(keystoreText(made.walletDir)).toContain(NOT_AN_OBJECT)
    expect(keystoreText(made.walletDir)).toContain(UNREAD)

    made.keyring.rotated = true
    expect((await again.keystore.phraseOf(ids[1] ?? '')).ok).toBe(true)
    expect(keystoreText(made.walletDir)).toContain(UNREAD)
    expect(keystoreText(made.walletDir)).toContain(NOT_AN_OBJECT)
  })

  it('is not listed, never opened by the keyring, and never signs: its id answers as an account that is not there', async () => {
    const { made } = await profileWith([1, UNREAD])
    const again = await reopen(made)
    const decrypt = vi.spyOn(made.keyring, 'decryptStringAsync')
    expect(again.keystore.list().map((account) => account.id)).not.toContain('future')
    expect(await again.keystore.phraseOf('future')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await again.keystore.phraseToSign('future')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await again.keystore.rename('future', 'Taken')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await again.keystore.markBackedUp('future')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await again.keystore.remove('future')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(decrypt).not.toHaveBeenCalled()
    expect(keystoreText(made.walletDir)).toContain(UNREAD)
  })

  it('is not read by a lent keystore either: a private runtime lists and signs from the readable ones only', async () => {
    const { made, ids } = await profileWith([1, UNREAD])
    const before = keystoreText(made.walletDir)
    const lent = make({ dir: made.dir, keyring: made.keyring, privateSession: true, borrowedFrom: join(made.walletDir, KEYSTORE_FILE) })
    expect(await lent.keystore.open()).toBe('existing')
    expect(lent.keystore.list().map((account) => account.id)).toEqual(ids)
    expect((await lent.keystore.phraseToSign(ids[0] ?? '')).ok).toBe(true)
    expect(await lent.keystore.phraseToSign('future')).toEqual({ ok: false, reason: 'unknown-account' })
    expect(keystoreText(made.walletDir)).toBe(before)
  })

  it.each([
    ['a missing field', '{"id":"x","label":"y"}'],
    ['a size no phrase has', '{"id":"x","label":"y","createdAt":1,"words":13,"backedUp":false,"sealed":"AA=="}'],
    ['an id that is not a text', '{"id":7,"label":"y","createdAt":1,"words":12,"backedUp":false,"sealed":"AA=="}']
  ])('keeps an account with %s where it is, and the readable ones around it usable', async (_name, text) => {
    const { made, ids } = await profileWith([1, text])
    const again = await reopen(made)
    expect(again.keystore.list().map((account) => account.id)).toEqual(ids)
    await again.keystore.markBackedUp(ids[0] ?? '')
    expect(keystoreText(made.walletDir)).toContain(text)
    expect(walletFiles(made.walletDir)).toEqual([KEYSTORE_FILE])
  })

  it('keeps the keys of a readable account and of the file that this build does not know', async () => {
    const made = make()
    await made.keystore.create({ label: 'One' })
    const stored = JSON.parse(keystoreText(made.walletDir)) as { accounts: Array<Record<string, unknown>> }
    const one = JSON.stringify(stored.accounts[0]).slice(0, -1)
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,"note":{ "a": 1.50 },"accounts":[${one},"derivation": [ 1, 2.0 ],"kdf":"v2"}]}`)
    const again = await reopen(made)
    const id = again.keystore.list()[0]?.id ?? ''
    expect((await again.keystore.rename(id, 'Renamed')).ok).toBe(true)
    const text = keystoreText(made.walletDir)
    expect(text).toContain('"derivation":[ 1, 2.0 ]')
    expect(text).toContain('"kdf":"v2"')
    expect(text).toContain('"note":{ "a": 1.50 }')
    expect((await reopen(again)).keystore.list()[0]?.label).toBe('Renamed')
  })

  it('keeps an account whose id repeats an earlier one, instead of reading two accounts of one id', async () => {
    const made = make()
    await made.keystore.create({ label: 'One' })
    const stored = JSON.parse(keystoreText(made.walletDir)) as { accounts: Array<Record<string, unknown>> }
    const repeat = JSON.stringify({ ...stored.accounts[0], label: 'Repeat', sealed: sealedBytes(PHRASE_A) })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), JSON.stringify({ version: 1, accounts: [stored.accounts[0], 'x'] }).replace('"x"', repeat))
    const again = await reopen(made)
    expect(again.keystore.list().map((account) => account.label)).toEqual(['One'])
    await again.keystore.rename(again.keystore.list()[0]?.id ?? '', 'Renamed')
    expect(keystoreText(made.walletDir)).toContain(repeat)
  })

  it('past the limit of accounts is kept, not read, and not lost by a save', async () => {
    const made = make()
    await made.keystore.create({ label: 'One' })
    const stored = JSON.parse(keystoreText(made.walletDir)) as { accounts: Array<Record<string, unknown>> }
    const many = Array.from({ length: MAX_ACCOUNTS + 3 }, (_, at) => ({ ...stored.accounts[0], id: `id${String(at)}`, label: `Account ${String(at)}` }))
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), JSON.stringify({ version: 1, accounts: many }))
    const again = await reopen(made)
    expect(again.keystore.list()).toHaveLength(MAX_ACCOUNTS)
    expect(await again.keystore.create({ label: 'One too many' })).toEqual({ ok: false, reason: 'too-many' })
    await again.keystore.rename('id0', 'Renamed')
    expect(idsOf(made.walletDir)).toEqual(many.map((account) => account['id']))
  })

  it('does not count against the limit of accounts: the readable ones fill it, and the file keeps the rest', async () => {
    const { made, ids } = await profileWith([1, UNREAD])
    const stored = JSON.parse(keystoreText(made.walletDir)) as { accounts: unknown[] }
    const filler = stored.accounts.filter((_, at) => at !== 1)
    const records = [...filler, ...Array.from({ length: MAX_ACCOUNTS - filler.length - 1 }, (_, at) => ({ ...(filler[0] as object), id: `id${String(at)}` }))]
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,"accounts":[${[...records.map((record) => JSON.stringify(record)), UNREAD].join(',')}]}`)
    const again = await reopen(made)
    expect(again.keystore.list()).toHaveLength(MAX_ACCOUNTS - 1)
    expect(again.keystore.unusableCount()).toBe(1)
    expect((await again.keystore.create({ label: 'The last one' })).ok).toBe(true)
    expect(await again.keystore.create({ label: 'One too many' })).toEqual({ ok: false, reason: 'too-many' })
    expect(keystoreText(made.walletDir)).toContain(UNREAD)
    expect(ids).toHaveLength(2)
  })

  it('does not refuse an account that lives in memory for the limit of accounts, since nothing of it is written', async () => {
    const made = make()
    await made.keystore.create({ label: 'One' })
    const stored = JSON.parse(keystoreText(made.walletDir)) as { accounts: Array<Record<string, unknown>> }
    const many = Array.from({ length: MAX_ACCOUNTS }, (_, at) => ({ ...stored.accounts[0], id: `id${String(at)}`, label: `Account ${String(at)}` }))
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), JSON.stringify({ version: 1, accounts: many }))
    const again = await reopen(made)
    const before = keystoreText(made.walletDir)
    expect(await again.keystore.importPhrase({ phrase: PHRASE_B, label: 'Memory', backedUp: true })).toEqual({ ok: false, reason: 'too-many' })
    const kept = await again.keystore.importPhrase({ phrase: PHRASE_B, label: 'Memory', memoryOnly: true })
    expect(kept.ok && kept.account.persisted).toBe(false)
    expect(again.keystore.list()).toHaveLength(MAX_ACCOUNTS + 1)
    expect(keystoreText(made.walletDir)).toBe(before)
  })

  it('is not given a second account of its id: a new account whose id it holds is refused and the file is unchanged', async () => {
    const { made } = await profileWith([1, UNREAD])
    const before = keystoreText(made.walletDir)
    const again = make({ dir: made.dir, keyring: made.keyring, newId: () => 'future' })
    expect(await again.keystore.open()).toBe('existing')
    expect(await again.keystore.create({ label: 'Three' })).toEqual({ ok: false, reason: 'not-saved' })
    expect(keystoreText(made.walletDir)).toBe(before)
  })

  it('says how many were kept in the log, and names no record or key', async () => {
    const { made } = await profileWith([1, UNREAD], [0, NOT_AN_OBJECT])
    const again = await reopen(made)
    const lines = again.logged.filter((line) => line.includes('kept'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('2')
    expect(lines.join('\n')).not.toMatch(/future|AAAA|kdf/)
  })
})

describe('a keystore file that would be read as too large', () => {
  /** A profile whose keystore holds one account and a member of the file this build keeps, `room` characters short of the size a start reads. */
  async function nearly (room: number): Promise<{ readonly made: Made, readonly before: string }> {
    const made = make()
    await made.keystore.create({ label: 'One' })
    const text = keystoreText(made.walletDir)
    const note = ',"note":"'
    const fill = MAX_FILE_BYTES - text.length - note.length - 1 - room
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `${text.slice(0, -1)}${note}${'x'.repeat(fill)}"}`)
    const before = keystoreText(made.walletDir)
    expect(Buffer.byteLength(before)).toBe(MAX_FILE_BYTES - room)
    return { made, before }
  }

  it('is not written: a new account is refused with its reason, the file stays as it was and is read again at the next start', async () => {
    const { made, before } = await nearly(50)
    const again = await reopen(made)
    expect(await again.keystore.create({ label: 'Two' })).toEqual({ ok: false, reason: 'too-large' })
    expect(await again.keystore.importPhrase({ phrase: PHRASE_B, label: 'Three' })).toEqual({ ok: false, reason: 'too-large' })
    expect(await again.keystore.rename(again.keystore.list()[0]?.id ?? '', 'x'.repeat(100))).toEqual({ ok: false, reason: 'too-large' })
    expect(keystoreText(made.walletDir)).toBe(before)
    expect((await reopen(again)).keystore.list()).toHaveLength(1)
    expect(walletFiles(made.walletDir)).toEqual([KEYSTORE_FILE])
  })

  it('is written up to the size a start reads and not a byte past it: a change that fills the room exactly is kept, one more byte is refused', async () => {
    const exact = await nearly(5)
    const fits = await reopen(exact.made)
    const id = fits.keystore.list()[0]?.id ?? ''
    expect((await fits.keystore.rename(id, 'Onexxxxx')).ok).toBe(true)
    expect(Buffer.byteLength(keystoreText(exact.made.walletDir))).toBe(MAX_FILE_BYTES)
    expect((await reopen(fits)).keystore.list()[0]?.label).toBe('Onexxxxx')

    const over = await nearly(4)
    const full = await reopen(over.made)
    expect(await full.keystore.rename(full.keystore.list()[0]?.id ?? '', 'Onexxxxx')).toEqual({ ok: false, reason: 'too-large' })
    expect(keystoreText(over.made.walletDir)).toBe(over.before)
  })

  it('takes a removal at that size, which only makes the file smaller', async () => {
    const { made, before } = await nearly(10)
    const again = await reopen(made)
    expect((await again.keystore.remove(again.keystore.list()[0]?.id ?? '')).ok).toBe(true)
    expect(Buffer.byteLength(keystoreText(made.walletDir))).toBeLessThan(Buffer.byteLength(before))
    expect((await reopen(again)).keystore.list()).toEqual([])
  })
})

describe('a keystore file this build cannot read as a whole', () => {
  it.each([
    ['is not JSON', 'not json {'],
    ['is another version', JSON.stringify({ version: 2, accounts: [{ id: 'x', sealed: 'AAAA' }] })],
    ['holds no list of accounts', JSON.stringify({ version: 1, accounts: {} })]
  ])('is copied beside itself byte for byte when it %s, and never written over', async (_name, text) => {
    const made = make()
    mkdirSync(made.walletDir, { recursive: true })
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), text)
    expect(await made.keystore.open()).toBe('unreadable')
    const [aside] = walletFiles(made.walletDir).filter((name) => name !== KEYSTORE_FILE)
    expect(readFileSync(join(made.walletDir, aside ?? ''), 'utf8')).toBe(text)
    expect(readFileSync(join(made.walletDir, KEYSTORE_FILE), 'utf8')).toBe(text)
  })

  it('is left where it is when it can be neither read nor copied, and nothing is written over it', async () => {
    const made = make()
    mkdirSync(join(made.walletDir, KEYSTORE_FILE), { recursive: true })
    expect(await made.keystore.open()).toBe('unreadable')
    expect(await made.keystore.create({ label: 'One' })).toEqual({ ok: false, reason: 'unreadable-file' })
    expect(walletFiles(made.walletDir)).toEqual([KEYSTORE_FILE])
  })
})

describe('an account whose id repeats an earlier one', () => {
  /** A keystore that holds account `One` and, after it, `copies` more records of its id sealed with another phrase. */
  async function repeated (copies = 1): Promise<{ readonly made: Made, readonly id: string, readonly repeats: readonly string[] }> {
    const made = make()
    await made.keystore.create({ label: 'One' })
    const stored = JSON.parse(keystoreText(made.walletDir)) as { accounts: Array<Record<string, unknown>> }
    const first = stored.accounts[0] ?? {}
    const repeats = Array.from({ length: copies }, (_, at) => JSON.stringify({ ...first, label: `Repeat ${String(at)}`, sealed: sealedBytes(PHRASE_B, at + 7) }))
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,"accounts":[${[JSON.stringify(first), ...repeats].join(',')}]}`)
    return { made, id: String(first['id']), repeats }
  }

  it('goes with the account when it is removed: no second key takes the id over at the next start', async () => {
    const { made, id } = await repeated(2)
    const again = await reopen(made)
    expect(again.keystore.list().map((account) => account.label)).toEqual(['One'])
    expect((await again.keystore.remove(id)).ok).toBe(true)
    expect(idsOf(made.walletDir)).toEqual([])
    expect(keystoreText(made.walletDir)).not.toContain('Repeat')
    expect((await reopen(again)).keystore.list()).toEqual([])
  })

  it('is never read by a private window that follows the file when the account is removed', async () => {
    const { made, id } = await repeated()
    const lent = make({ dir: made.dir, keyring: made.keyring, privateSession: true, borrowedFrom: join(made.walletDir, KEYSTORE_FILE) })
    expect(await lent.keystore.open()).toBe('existing')
    expect(await lent.keystore.phraseToSign(id)).toEqual(await made.keystore.phraseOf(id))
    const normal = await reopen(made)
    expect((await normal.keystore.remove(id)).ok).toBe(true)
    expect(lent.keystore.list()).toEqual([])
    expect(await lent.keystore.phraseToSign(id)).toEqual({ ok: false, reason: 'unknown-account' })
  })

  it('stays when another account is changed, and an unreadable record of the same id stays after the removal', async () => {
    const { made, id, repeats } = await repeated()
    const stored = (JSON.parse(keystoreText(made.walletDir)) as { accounts: unknown[] }).accounts.map((account) => JSON.stringify(account))
    const named = `{"id":${JSON.stringify(id)},"label":"Newer","words":36,"sealed":"AAAA","kdf":"v2"}`
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,"accounts":[${[...stored, named].join(',')}]}`)
    const again = await reopen(made)
    expect((await again.keystore.rename(id, 'Renamed')).ok).toBe(true)
    expect(keystoreText(made.walletDir)).toContain(repeats[0] ?? '')
    expect((await again.keystore.remove(id)).ok).toBe(true)
    expect(keystoreText(made.walletDir)).toContain(named)
    expect(keystoreText(made.walletDir)).not.toContain('Repeat')
  })

  it('says whether a record of an account that this build cannot read stays with it, for the words of the removal', async () => {
    const { made, id } = await repeated()
    const stored = (JSON.parse(keystoreText(made.walletDir)) as { accounts: unknown[] }).accounts.map((account) => JSON.stringify(account))
    const again = await reopen(made)
    expect(again.keystore.keepsRecordOf(id)).toBe(false)
    expect(again.keystore.keepsRecordOf('nobody')).toBe(false)
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,"accounts":[${[...stored, `{"id":${JSON.stringify(id)},"words":36,"sealed":"AAAA"}`].join(',')}]}`)
    const newer = await reopen(made)
    expect(newer.keystore.keepsRecordOf(id)).toBe(true)
    expect((await newer.keystore.remove(id)).ok).toBe(true)
    expect(newer.keystore.keepsRecordOf(id)).toBe(true)
  })

  it('is counted in the log, with no id and no key', async () => {
    const { made, id } = await repeated(2)
    const again = await reopen(made)
    const lines = again.logged.filter((line) => line.includes('repeat'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('2')
    expect(lines.join('\n')).not.toContain(id)
    expect(lines.join('\n')).not.toMatch(/sealed|AAAA/)
  })
})

describe('the accounts a keystore keeps and does not list', () => {
  /** A profile whose keystore file holds `count` readable accounts, ids `id0`.., all sealed with the phrase of the first. */
  async function holding (count: number, extra: readonly string[] = []): Promise<Made> {
    const made = make()
    await made.keystore.create({ label: 'One' })
    const stored = JSON.parse(keystoreText(made.walletDir)) as { accounts: Array<Record<string, unknown>> }
    const many = Array.from({ length: count }, (_, at) => JSON.stringify({ ...stored.accounts[0], id: `id${String(at)}`, label: `Account ${String(at)}` }))
    writeFileSync(join(made.walletDir, KEYSTORE_FILE), `{"version":1,"accounts":[${[...many, ...extra].join(',')}]}`)
    return made
  }

  it('fill the limit with the accounts listed: after a removal a new account is refused with words that say so, and nothing is lost', async () => {
    const made = await holding(MAX_ACCOUNTS + 6)
    const again = await reopen(made)
    expect(again.keystore.list()).toHaveLength(MAX_ACCOUNTS)
    expect((await again.keystore.remove('id0')).ok).toBe(true)
    const before = keystoreText(made.walletDir)
    expect(await again.keystore.create({ label: 'New' })).toEqual({ ok: false, reason: 'too-many-kept' })
    expect(await again.keystore.importPhrase({ phrase: PHRASE_B, label: 'Imported' })).toEqual({ ok: false, reason: 'too-many-kept' })
    expect(keystoreText(made.walletDir)).toBe(before)
    expect(idsOf(made.walletDir)).toHaveLength(MAX_ACCOUNTS + 5)
  })

  it('are made room for by removing enough accounts, and the account made then is listed at the next start and shows its phrase', async () => {
    const made = await holding(MAX_ACCOUNTS + 6)
    const again = await reopen(made)
    for (let at = 0; at < 6; at += 1) await again.keystore.remove(`id${String(at)}`)
    expect(await again.keystore.create({ label: 'Still full' })).toEqual({ ok: false, reason: 'too-many-kept' })
    await again.keystore.remove('id6')
    const created = await again.keystore.create({ label: 'Fresh' })
    expect(created.ok).toBe(true)
    const later = await reopen(again)
    const fresh = later.keystore.list().find((account) => account.label === 'Fresh')
    expect(fresh).toBeDefined()
    expect((await later.keystore.phraseOf(fresh?.id ?? '')).ok).toBe(true)
    expect(later.keystore.list()).toHaveLength(MAX_ACCOUNTS)
  })

  it('count against the limit only when this build can read them: a record it cannot read leaves the room as it was', async () => {
    const made = await holding(MAX_ACCOUNTS - 2, [UNREAD, NOT_AN_OBJECT, 'null'])
    const again = await reopen(made)
    expect((await again.keystore.create({ label: 'Sixty-three' })).ok).toBe(true)
    expect((await again.keystore.create({ label: 'Sixty-four' })).ok).toBe(true)
    expect(await again.keystore.create({ label: 'Sixty-five' })).toEqual({ ok: false, reason: 'too-many' })
  })

  it('are told from the ones it cannot use: only an account in a form this build cannot read is called unusable', async () => {
    const repeat = JSON.stringify({ id: 'id0', label: 'Repeat', createdAt: 1, words: 12, backedUp: false, sealed: sealedBytes(PHRASE_B) })
    const made = await holding(MAX_ACCOUNTS + 2, [repeat, 'null', '7', NOT_AN_OBJECT, '[1,2]', UNREAD])
    const again = await reopen(made)
    expect(again.keystore.unusableCount()).toBe(1)
    expect(again.keystore.list()).toHaveLength(MAX_ACCOUNTS)
  })

  it('reach the problems path of a report once, with fixed words and counts only, when anything of the file is kept', async () => {
    const notes: Array<{ summary: string, code: string, detail: string }> = []
    const made = await holding(MAX_ACCOUNTS + 2, [UNREAD, NOT_AN_OBJECT])
    const again = make({ dir: made.dir, keyring: made.keyring, noteProblem: (problem) => { notes.push(problem) } })
    await again.keystore.open()
    expect(notes).toHaveLength(1)
    expect(notes[0]?.code).toBe('accounts-kept')
    expect(notes[0]?.detail).toMatch(/unusable 1/)
    expect(notes[0]?.detail).toMatch(/past the limit 2/)
    expect(`${notes[0]?.summary ?? ''}${notes[0]?.detail ?? ''}`).not.toMatch(/future|AAAA|kdf|id0/)
    const clean = make()
    const quiet: unknown[] = []
    const fresh = make({ dir: clean.dir, keyring: clean.keyring, noteProblem: (problem) => { quiet.push(problem) } })
    await fresh.keystore.open()
    expect(quiet).toEqual([])
  })
})
