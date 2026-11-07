import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ACCOUNT_KEYS_NOT_COPIED } from '../../integrations/stored-file.js'
import { ACCOUNT_KEYS_FILE, PINS_ASIDE_PREFIX, createAccountKeyPins } from '../account-key-pins.js'

const A = 'integration:https://a.example#keys'
const NAME = 'one\nsecp256k1-ecdsa\nm/9\'/0\'/0\'/0/0'
const K1 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 1)
const K2 = Uint8Array.from({ length: 33 }, (_unused, at) => at + 80)
const NEWER = '{"version":2,"pins":{"x":{}}}'
const GOOD = (key: Uint8Array): string => `{"version":1,"pins":{${JSON.stringify(A)}:{${JSON.stringify(NAME)}:"${Buffer.from(key).toString('hex')}"}},"changed":[]}\n`

const folders: string[] = []
function folderWith (text: string | undefined): string {
  const made = mkdtempSync(join(tmpdir(), 'orivon-key-pins-aside-'))
  folders.push(made)
  if (text !== undefined) writeFileSync(join(made, ACCOUNT_KEYS_FILE), text)
  return made
}
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

const copiesIn = (dir: string): string[] => readdirSync(dir).filter((name) => name.startsWith(PINS_ASIDE_PREFIX))

describe('a file of keys this build cannot read, set aside by the person', () => {
  it('says what blocks it, names the copy, and says nothing of a restart in words of a file of another form', () => {
    const dir = folderWith(NEWER)
    const pins = createAccountKeyPins({ dir, log: () => {} })
    const [copy] = copiesIn(dir)
    expect(pins.blocked()).toEqual({ cause: 'form', copy })
    expect(pins.asides()).toEqual([copy])
    const words = pins.heldBack(A) ?? ''
    expect(words).toMatch(/not one this version of Orivon can read.*Wallet page.*set it aside/)
    expect(words).not.toMatch(/restart/i)
  })

  it('is moved onto its copy, kept, and every Account is then held to the first key it answers', () => {
    const dir = folderWith(NEWER)
    const pins = createAccountKeyPins({ dir, log: () => {} })
    const copy = pins.blocked()?.copy ?? ''
    expect(pins.put(A, NAME, K1)).toBe(false)
    expect(pins.startAgain()).toEqual({ ok: true, copy })
    expect(copiesIn(dir)).toEqual([copy])
    expect(readFileSync(join(dir, copy), 'utf8')).toBe(NEWER)
    expect(existsSync(join(dir, ACCOUNT_KEYS_FILE))).toBe(false)
    expect(pins.blocked()).toBeUndefined()
    expect(pins.heldBack(A)).toBeUndefined()
    expect(pins.put(A, NAME, K1)).toBe(true)
    expect(pins.put(A, NAME, K2)).toBe(false)
    expect(createAccountKeyPins({ dir, log: () => {} }).get(A, NAME)).toEqual(K1)
    expect(readFileSync(join(dir, copy), 'utf8')).toBe(NEWER)
  })

  it('keeps the file under a name of its own when it is no longer the one that was copied, or its copy is gone', () => {
    const edited = folderWith(NEWER)
    const pins = createAccountKeyPins({ dir: edited, log: () => {} })
    writeFileSync(join(edited, ACCOUNT_KEYS_FILE), '{"version":3}')
    expect(pins.startAgain().ok).toBe(true)
    expect(copiesIn(edited).map((name) => readFileSync(join(edited, name), 'utf8')).sort()).toEqual(['{"version":3}', NEWER].sort())
    const lost = folderWith(NEWER)
    const again = createAccountKeyPins({ dir: lost, log: () => {} })
    rmSync(join(lost, again.blocked()?.copy ?? ''))
    expect(again.startAgain().ok).toBe(true)
    expect(copiesIn(lost).map((name) => readFileSync(join(lost, name), 'utf8'))).toEqual([NEWER])
  })

  it('moves nothing when the file was mended, or moved out by hand, and reads it as it now is', () => {
    const mended = folderWith(NEWER)
    const pins = createAccountKeyPins({ dir: mended, log: () => {} })
    writeFileSync(join(mended, ACCOUNT_KEYS_FILE), GOOD(K1))
    expect(pins.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(pins.blocked()).toBeUndefined()
    expect(pins.get(A, NAME)).toEqual(K1)
    expect(readFileSync(join(mended, ACCOUNT_KEYS_FILE), 'utf8')).toBe(GOOD(K1))
    const gone = folderWith(NEWER)
    const other = createAccountKeyPins({ dir: gone, log: () => {} })
    rmSync(join(gone, ACCOUNT_KEYS_FILE))
    expect(other.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(other.blocked()).toBeUndefined()
    expect(other.put(A, NAME, K2)).toBe(true)
  })

  it('is refused when nothing blocks, for a file that could not be read at all, and in a private session', () => {
    const plain = createAccountKeyPins({ dir: folderWith(GOOD(K1)), log: () => {} })
    expect(plain.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(plain.get(A, NAME)).toEqual(K1)
    const unreadable = folderWith(undefined)
    mkdirSync(join(unreadable, ACCOUNT_KEYS_FILE))
    const folderInTheWay = createAccountKeyPins({ dir: unreadable, log: () => {} })
    expect(folderInTheWay.blocked()).toEqual({ cause: 'read' })
    expect(folderInTheWay.heldBack(A)).toMatch(/restart Orivon/)
    expect(folderInTheWay.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    const dir = folderWith(NEWER)
    const session = createAccountKeyPins({ dir, writable: false, log: () => {} })
    expect(session.blocked()).toEqual({ cause: 'form' })
    expect(session.startAgain()).toEqual({ ok: false, reason: 'not-blocked' })
    expect(session.asides()).toEqual([])
    expect(session.heldBack(A)).toMatch(/private window/)
    expect(readFileSync(join(dir, ACCOUNT_KEYS_FILE), 'utf8')).toBe(NEWER)
    expect(copiesIn(dir)).toEqual([])
  })

  it('tells a report that the profile\'s file could not be copied when a private window holds the file given in its place, and the other copies as they are', () => {
    const detailsOf = (text: string): string[] => {
      const details: string[] = []
      const pins = createAccountKeyPins({ dir: folderWith(text), writable: false, log: () => {}, noteProblem: (problem) => { details.push(problem.detail) } })
      expect(pins.blocked()).toEqual({ cause: 'form' })
      return details
    }
    expect(detailsOf(ACCOUNT_KEYS_NOT_COPIED)).toEqual(['the profile\'s file could not be copied for this private window'])
    expect(detailsOf(NEWER)).toEqual(['the copy given to this private window is not one this version reads'])
  })

  it('says no copy was kept when none could be made, and still lets the person set it aside', () => {
    const dir = folderWith(NEWER)
    for (let n = 0; n < 64; n += 1) writeFileSync(join(dir, `${PINS_ASIDE_PREFIX}used-${String(n)}`), `other ${String(n)}`)
    const pins = createAccountKeyPins({ dir, log: () => {} })
    expect(pins.blocked()).toEqual({ cause: 'form' })
    const words = pins.heldBack(A) ?? ''
    expect(words).toMatch(/no copy of it could be kept/)
    expect(words).not.toMatch(/restart/i)
    expect(words).toMatch(/if setting it aside fails, check that the wallet folder of your profile can be written/)
    expect(pins.startAgain()).toMatchObject({ ok: true })
    expect(existsSync(join(dir, ACCOUNT_KEYS_FILE))).toBe(false)
  })
})

describe('the copies of a file of keys that are listed', () => {
  it('are the finished ones: a copy a stop cut short is not named to the person', () => {
    const dir = folderWith(NEWER)
    const pins = createAccountKeyPins({ dir, log: () => {} })
    const [copy] = copiesIn(dir)
    writeFileSync(join(dir, `${PINS_ASIDE_PREFIX}1000-ab12cd34.partial`), 'cut')

    expect(pins.asides()).toEqual([copy])
  })
})
