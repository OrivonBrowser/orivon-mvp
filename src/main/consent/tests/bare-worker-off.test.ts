import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BareWorkerOff } from '../bare-worker-off.js'

const A = 'https://k51aaa.ipns.orivon'
const B = 'https://k51bbb.ipns.orivon'

let folder: string
let file: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'orivon-bare-off-'))
  file = join(folder, 'nested', 'bare-worker-off.json')
})
afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

describe('BareWorkerOff', () => {
  it('starts empty when there is no file, and says nothing is wrong', () => {
    const store = new BareWorkerOff(file)
    expect(store.why(A)).toBeUndefined()
    expect(store.status()).toEqual({ off: [], lastError: null })
  })

  it('keeps what the person turned off on disk, and a new run reads it back', () => {
    const store = new BareWorkerOff(file)
    store.set(B, true)
    store.set(A, true)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 1, off: [A, B] })
    const again = new BareWorkerOff(file)
    expect(again.why(A)).toBeDefined()
    expect(again.why(B)).toBeDefined()
    expect(again.why('https://k51ccc.ipns.orivon')).toBeUndefined()
  })

  it('forgets an origin that is turned on again, on disk too', () => {
    const store = new BareWorkerOff(file)
    store.set(A, true)
    store.set(A, false)
    expect(store.why(A)).toBeUndefined()
    expect(new BareWorkerOff(file).why(A)).toBeUndefined()
  })

  it('writes nothing for a switch that changes nothing', () => {
    const store = new BareWorkerOff(file)
    store.set(A, false)
    expect(() => readFileSync(file, 'utf8')).toThrow()
  })

  it('has every origin off in a private session until it is turned on, keeps nothing, and says nothing is wrong', () => {
    const store = new BareWorkerOff(null)
    expect([store.why(A), store.why(B)]).toEqual(['private', 'private'])
    store.set(A, false)
    expect([store.why(A), store.why(B)]).toEqual([undefined, 'private'])
    store.set(A, true)
    expect(store.why(A)).toBe('person')
    expect(store.status()).toEqual({ off: [A], lastError: null })
    expect(readdirSync(folder)).toEqual([])
    expect(new BareWorkerOff(null).why(A)).toBe('private')
  })

  it.each([
    ['text that is not JSON', 'nope'],
    ['an empty file', ''],
    ['a list of another version', JSON.stringify({ version: 2, off: [A] })],
    ['no list', JSON.stringify({ version: 1 })],
    ['a list with an entry that is no text', JSON.stringify({ version: 1, off: [A, 5] })],
    ['a list with an absurdly long entry', JSON.stringify({ version: 1, off: ['x'.repeat(400)] })],
    ['a list longer than any this browser keeps', JSON.stringify({ version: 1, off: Array.from({ length: 10_001 }, (_, n) => `https://k51${String(n)}.ipns.orivon`) })]
  ])('takes %s for a record that was lost: every origin is off until it is turned on, and why is said', (_name, text) => {
    const path = join(folder, 'f.json')
    writeFileSync(path, text)
    const store = new BareWorkerOff(path)
    expect(store.why(B)).toBe('lost')
    expect(store.status().lastError).toMatch(/could not be read, so each is off until it is turned on/)
  })

  it('takes a file that is there and cannot be opened for a lost record too', () => {
    const store = new BareWorkerOff(folder)
    expect(store.why(A)).toBeDefined()
    expect(store.status().lastError).toMatch(/could not be read/)
  })

  it('keeps the entries of a damaged list that can be read as turned off by the person', () => {
    writeFileSync(join(folder, 'f.json'), JSON.stringify({ version: 1, off: [A, null] }))
    const store = new BareWorkerOff(join(folder, 'f.json'))
    expect(store.status().off).toEqual([A])
    expect([store.why(A), store.why(B)]).toEqual(['person', 'lost'])
  })

  it('remembers in the file that the record was lost, so turning one origin on does not turn the others on at the next start', () => {
    const path = join(folder, 'f.json')
    writeFileSync(path, 'nope')
    new BareWorkerOff(path).set(A, false)
    const again = new BareWorkerOff(path)
    expect([again.why(A), again.why(B)]).toEqual([undefined, 'lost'])
    expect(again.status().lastError).toMatch(/earlier list/)
    again.set(A, true)
    again.set(B, false)
    const later = new BareWorkerOff(path)
    expect([later.why(A), later.why(B)]).toEqual(['person', undefined])
  })

  it('still counts a switch for this run when the file cannot be written, and says so', () => {
    writeFileSync(join(folder, 'blocker'), 'a file where a folder should be')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const store = new BareWorkerOff(join(folder, 'blocker', 'bare-worker-off.json'))
    store.set(A, true)
    expect(store.why(A)).toBeDefined()
    expect(store.status().lastError).toMatch(/could not be kept on disk/)
    error.mockRestore()
  })
})
