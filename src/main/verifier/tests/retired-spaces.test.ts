// What the browser's store of code spaces tells before the integration host listens is written down as it is told, so a browser that quits first still owes it at its next start: it is given to the first
// listener once, in the order it was told, and a later start finds nothing left.
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createRetiredSpaces } from '../retired-spaces.js'

// What the browser stamps a space as: the base64url of a SHA-256.
const ONE = 'A'.repeat(43)
const TWO = 'B'.repeat(43)
const THREE = 'C'.repeat(43)
const file = (): string => join(mkdtempSync(join(tmpdir(), 'orivon-retired-')), 'early.txt')

function told (spaces: ReturnType<typeof createRetiredSpaces>): Array<readonly string[]> {
  const heard: Array<readonly string[]> = []
  spaces.listen((retired) => { heard.push(retired) })
  return heard
}

describe('a tell made before anyone listens', () => {
  it('is still owed after the browser quits before the host listens', () => {
    const path = file()
    const before = createRetiredSpaces()
    before.writeAhead(path)
    before.tell([ONE, TWO])
    before.tell([THREE])
    const after = createRetiredSpaces()
    after.writeAhead(path)
    expect(told(after)).toEqual([[ONE, TWO, THREE]])
  })

  it('is given to the first listener once, and the next start finds none left', () => {
    const path = file()
    const first = createRetiredSpaces()
    first.writeAhead(path)
    first.tell([ONE])
    expect(told(first)).toEqual([[ONE]])
    expect(existsSync(path)).toBe(false)
    const second = createRetiredSpaces()
    second.writeAhead(path)
    expect(told(second)).toEqual([])
  })

  it('stays in the file until the first listener says it wrote what it was given, and is given again at the next start when it could not', () => {
    const path = file()
    const before = createRetiredSpaces()
    before.writeAhead(path)
    before.tell([ONE, TWO])
    // The sender could not write its ledger, so a quit now would lose them if the file were gone.
    before.listen(() => false)
    expect(existsSync(path)).toBe(true)
    const after = createRetiredSpaces()
    after.writeAhead(path)
    expect(told(after)).toEqual([[ONE, TWO]])
    expect(existsSync(path)).toBe(false)
  })

  it('keeps what an earlier run left ahead of what this run tells, in the order told', () => {
    const path = file()
    const earlier = createRetiredSpaces()
    earlier.writeAhead(path)
    earlier.tell([ONE])
    const now = createRetiredSpaces()
    now.writeAhead(path)
    now.tell([TWO])
    const heard = told(now)
    expect(heard).toEqual([[ONE, TWO]])
  })

  it('is written down when it is told before the file is named, as when it is told after', () => {
    const path = file()
    const early = createRetiredSpaces()
    early.tell([ONE])
    early.writeAhead(path)
    early.tell([TWO])
    const restarted = createRetiredSpaces()
    restarted.writeAhead(path)
    expect(told(restarted)).toEqual([[ONE, TWO]])
  })

  it('writes nothing once someone listens, and nothing at all with no file named', () => {
    const path = file()
    const spaces = createRetiredSpaces()
    spaces.writeAhead(path)
    const heard = told(spaces)
    spaces.tell([ONE])
    expect(heard).toEqual([[ONE]])
    expect(existsSync(path)).toBe(false)
    const unnamed = createRetiredSpaces()
    unnamed.writeAhead(undefined)
    unnamed.tell([TWO])
    expect(told(unnamed)).toEqual([[TWO]])
  })

  it('does not tell a line a quit cut short, or one that names no stamp, and does not let it spoil the next', () => {
    const path = file()
    writeFileSync(path, `${ONE}\n\n${'x'.repeat(300)}\n${TWO.slice(0, 20)}`)
    const spaces = createRetiredSpaces()
    spaces.writeAhead(path)
    spaces.tell([THREE])
    const restarted = createRetiredSpaces()
    restarted.writeAhead(path)
    expect(told(restarted)).toEqual([[ONE, THREE]])
  })

  it('is kept in memory when the file cannot be written, and told to whoever listens', () => {
    const blocker = file()
    writeFileSync(blocker, '')
    const spaces = createRetiredSpaces()
    spaces.writeAhead(join(blocker, 'early.txt'))
    spaces.tell([ONE])
    expect(told(spaces)).toEqual([[ONE]])
  })

  it('never lets the file grow without bound', () => {
    const path = file()
    const spaces = createRetiredSpaces()
    spaces.writeAhead(path)
    const many = Array.from({ length: 70_000 }, (_, at) => String(at).padStart(43, '0'))
    spaces.tell(many)
    expect(readFileSync(path, 'utf8').split('\n').length - 1).toBe(65_536)
    const restarted = createRetiredSpaces()
    restarted.writeAhead(path)
    expect(told(restarted)[0]).toHaveLength(65_536)
  })
})

describe('a space a protocol call handed', () => {
  it('is given to the first listener with the route it was handed on, in the order it was handed, and to a later one as it is handed', () => {
    const spaces = createRetiredSpaces()
    spaces.hand('integration:one', ONE)
    spaces.hand('integration:one', TWO, { route: 'nym' })
    const heard: Array<readonly [string, string, string | undefined]> = []
    spaces.listenHanded((principal, space, to) => { heard.push([principal, space, to.route]) })
    spaces.hand('integration:two', THREE, { route: 'socks5' })
    expect(heard).toEqual([['integration:one', ONE, undefined], ['integration:one', TWO, 'nym'], ['integration:two', THREE, 'socks5']])
  })
})

describe('a watcher of the spaces told', () => {
  it('hears each tell as it is made, before or after anyone listens, until it leaves', () => {
    const spaces = createRetiredSpaces()
    const heard: Array<readonly string[]> = []
    const leave = spaces.watch((retired) => { heard.push(retired) })
    spaces.tell([ONE])
    const listened = told(spaces)
    spaces.tell([TWO])
    leave()
    spaces.tell([THREE])
    expect(heard).toEqual([[ONE], [TWO]])
    expect(listened).toEqual([[ONE], [TWO], [THREE]])
  })

  it('never keeps the listener from a tell by failing', () => {
    const spaces = createRetiredSpaces()
    spaces.watch(() => { throw new Error('a watcher that fails') })
    const listened = told(spaces)
    spaces.tell([ONE])
    expect(listened).toEqual([[ONE]])
  })
})

describe('whether a host that held data under a retired space was reached', () => {
  it('is what the listener answers, and false when nobody listens or the listener leaves', () => {
    const spaces = createRetiredSpaces()
    expect(spaces.asleep([ONE])).toBe(false)
    spaces.listen(() => {}, (retired) => retired.includes(ONE))
    expect(spaces.asleep([ONE, TWO])).toBe(true)
    expect(spaces.asleep([TWO])).toBe(false)
    spaces.listen(() => {})
    expect(spaces.asleep([ONE])).toBe(false)
    spaces.listen(() => {}, () => true)
    spaces.listen(undefined)
    expect(spaces.asleep([ONE])).toBe(false)
  })
})
