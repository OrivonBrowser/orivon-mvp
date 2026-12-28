// The copy of the packages' preference files, where a file is replaced between the check and the copy. The check of the folder and of each file reads the real files; the unit
// swaps one after `lstatSync` has looked at it, which a plain copy would follow.
import { execFileSync } from 'node:child_process'
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_PREFERENCE_BYTES, PACKAGE_PREFERENCES_DIR, copyPackagePreferences } from '../package-preferences.js'

const after = vi.hoisted(() => ({ lstat: undefined as ((path: string) => void) | undefined, create: undefined as ((path: string) => void) | undefined, caseless: false, made: 0, open: new Set<number>(), identity: undefined as { path: string, dev: bigint, ino: bigint } | undefined }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  /** The entry of `path`'s folder that `path` names on a disk that does not tell `A.json` from `a.json`. */
  const folded = (path: unknown): unknown => {
    if (!after.caseless || typeof path !== 'string' || real.existsSync(path)) return path
    const entry = real.existsSync(dirname(path)) ? real.readdirSync(dirname(path)).find((each) => each.toLowerCase() === basename(path).toLowerCase()) : undefined
    return entry === undefined ? path : join(dirname(path), entry)
  }
  return {
    ...real,
    lstatSync: ((...args: Parameters<typeof real.lstatSync>) => {
      const path = folded(args[0]) as string
      const stat = real.lstatSync(path, args[1] as never)
      after.lstat?.(String(args[0]))
      const told = after.identity
      return told !== undefined && path === told.path ? { ...stat, dev: told.dev, ino: told.ino } : stat
    }) as typeof real.lstatSync,
    openSync: ((...args: Parameters<typeof real.openSync>) => {
      const [path, flags] = args
      // A blocking open of a pipe with no writer never returns, which in a unit would hang the worker: it is refused here as what it would be.
      if (typeof path === 'string' && real.statSync(path, { throwIfNoEntry: false })?.isFIFO() === true && (Number(flags) & real.constants.O_NONBLOCK) === 0) throw new Error('the open would block on a pipe')
      if (flags === 'wx' && typeof path === 'string') {
        after.create?.(path)
        // A disk that does not tell `A.json` from `a.json`: an exclusive create of a name finds the one that differs only in case already there.
        if (after.caseless && real.readdirSync(dirname(path)).some((entry) => entry.toLowerCase() === basename(path).toLowerCase())) {
          throw Object.assign(new Error(`EEXIST: file already exists, open '${path}'`), { code: 'EEXIST' })
        }
      }
      const fd = real.openSync(...args)
      if (flags === 'wx') { after.made += 1; after.open.add(fd) }
      return fd
    }) as typeof real.openSync,
    closeSync: ((fd: number) => { after.open.delete(fd); real.closeSync(fd) }) as typeof real.closeSync
  }
})

/** Runs `swap` once, just after the copy has looked at `file` and before it opens it. */
function afterLookAt (file: string, swap: () => void): void {
  after.lstat = (path) => {
    if (path !== file) return
    after.lstat = undefined
    swap()
  }
}

/** Whether the disk the units write on tells `A.json` from `a.json`: where it does not, two such files cannot be made. */
const diskIgnoresCase = ((): boolean => {
  const probe = mkdtempSync(join(tmpdir(), 'orivon-case-probe-'))
  try {
    writeFileSync(join(probe, 'probe.json'), '')
    return existsSync(join(probe, 'PROBE.JSON'))
  } finally {
    rmSync(probe, { recursive: true, force: true })
  }
})()

let root: string
let from: string
let into: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-prefs-test-'))
  from = join(root, 'from')
  into = join(root, 'into')
  mkdirSync(join(from, PACKAGE_PREFERENCES_DIR), { recursive: true })
  mkdirSync(into)
  after.lstat = undefined
  after.create = undefined
  after.caseless = false
  after.made = 0
  after.open = new Set()
  after.identity = undefined
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

describe('copying the packages\' preference files', () => {
  it.skipIf(process.platform === 'win32')('refuses a file that became a link after it was checked, and copies nothing of where the link points', () => {
    const file = join(from, PACKAGE_PREFERENCES_DIR, 'a.json')
    const secret = join(root, 'secret.json')
    writeFileSync(file, '{"values":{}}')
    writeFileSync(secret, 'SECRET-TEXT')
    afterLookAt(file, () => {
      renameSync(file, join(root, 'moved.json'))
      symlinkSync(secret, file)
    })
    expect(() => { copyPackagePreferences(from, into, ['a.json']) }).toThrow(/a\.json/)
    expect(() => readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'))).toThrow()
  })

  it.skipIf(process.platform === 'win32')('refuses a file that became a pipe after it was checked, without waiting for a writer', () => {
    const file = join(from, PACKAGE_PREFERENCES_DIR, 'a.json')
    writeFileSync(file, '{"values":{}}')
    afterLookAt(file, () => {
      renameSync(file, join(root, 'moved.json'))
      execFileSync('mkfifo', [file])
    })
    expect(() => { copyPackagePreferences(from, into, ['a.json']) }).toThrow(/a\.json is not a regular file/)
    expect(() => readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'))).toThrow()
  })

  it('copies a file that has another name as any other, and says once, with a count and no path, that it did', () => {
    const file = join(from, PACKAGE_PREFERENCES_DIR, 'a.json')
    writeFileSync(file, '{"values":{}}')
    linkSync(file, join(root, 'elsewhere.json'))
    const said: string[] = []
    copyPackagePreferences(from, into, ['a.json'], (line) => { said.push(line) })
    expect(readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'), 'utf8')).toBe('{"values":{}}')
    expect(said).toHaveLength(1)
    expect(said[0]).toContain('1')
    expect(said[0]).not.toContain('a.json')
    expect(said[0]).not.toContain(root)
  })

  it('says nothing when no file has another name', () => {
    writeFileSync(join(from, PACKAGE_PREFERENCES_DIR, 'a.json'), '{"values":{}}')
    const said: string[] = []
    copyPackagePreferences(from, into, ['a.json'], (line) => { said.push(line) })
    expect(said).toEqual([])
  })

  it('copies two listed names that differ only in case once, on a disk that does not tell them apart: the second is the file the first made', () => {
    const folder = join(from, PACKAGE_PREFERENCES_DIR)
    writeFileSync(join(folder, 'A.json'), '{"values":{}}')
    writeFileSync(join(folder, 'a.json'), '{"values":{}}')
    after.caseless = true
    copyPackagePreferences(from, into, ['A.json', 'a.json'])
    expect(readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'A.json'), 'utf8')).toBe('{"values":{}}')
  })

  it.skipIf(diskIgnoresCase)('copies two listed names that differ only in case as two files, on a disk that tells them apart', () => {
    const folder = join(from, PACKAGE_PREFERENCES_DIR)
    writeFileSync(join(folder, 'A.json'), '{"a":1}')
    writeFileSync(join(folder, 'a.json'), '{"a":2}')
    copyPackagePreferences(from, into, ['A.json', 'a.json'])
    expect(readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'A.json'), 'utf8')).toBe('{"a":1}')
    expect(readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'), 'utf8')).toBe('{"a":2}')
  })

  it.skipIf(diskIgnoresCase)('refuses a name whose file this copy did not make, though a name of it in another case was written: it is told by the file and not by the name', () => {
    const folder = join(from, PACKAGE_PREFERENCES_DIR)
    writeFileSync(join(folder, 'A.json'), '{"a":1}')
    writeFileSync(join(folder, 'a.json'), '{"a":2}')
    const planted = join(into, PACKAGE_PREFERENCES_DIR, 'a.json')
    after.create = (path) => {
      if (path !== planted) return
      after.create = undefined
      writeFileSync(planted, 'planted')
    }
    expect(() => { copyPackagePreferences(from, into, ['A.json', 'a.json']) }).toThrow(/EEXIST/)
    expect(readFileSync(planted, 'utf8')).toBe('planted')
  })

  it('refuses a name whose file was deleted and another put at its path that the system gave the inode the made one freed: that file is not one this copy made', () => {
    const folder = join(from, PACKAGE_PREFERENCES_DIR)
    writeFileSync(join(folder, 'A.json'), '{"a":1}')
    writeFileSync(join(folder, 'a.json'), '{"a":2}')
    const made = join(into, PACKAGE_PREFERENCES_DIR, 'A.json')
    after.caseless = true
    after.create = (path) => {
      if (path !== join(into, PACKAGE_PREFERENCES_DIR, 'a.json')) return
      after.create = undefined
      const freed = lstatSync(made, { bigint: true })
      rmSync(made)
      writeFileSync(made, 'planted')
      // The system may hand a freed inode to the next file made (ext4 does); the planted file is told to have it, as that would make it.
      after.identity = { path: made, dev: freed.dev, ino: freed.ino }
    }
    expect(() => { copyPackagePreferences(from, into, ['A.json', 'a.json']) }).toThrow(/EEXIST/)
    expect(readFileSync(made, 'utf8')).toBe('planted')
  })

  it('refuses a name at which a hard link to a file this copy made was put between two picks: a made file is the answer only for its own name, and for a name that differs from it in case alone', () => {
    const folder = join(from, PACKAGE_PREFERENCES_DIR)
    writeFileSync(join(folder, 'a.json'), '{"a":1}')
    writeFileSync(join(folder, 'b.json'), '{"a":2}')
    const madeA = join(into, PACKAGE_PREFERENCES_DIR, 'a.json')
    const laterB = join(into, PACKAGE_PREFERENCES_DIR, 'b.json')
    after.create = (path) => {
      if (path !== laterB) return
      after.create = undefined
      linkSync(madeA, laterB)
    }
    expect(() => { copyPackagePreferences(from, into, ['a.json', 'b.json']) }).toThrow(/EEXIST/)
    expect(readFileSync(laterB, 'utf8'), 'the second pick is not the copy of its own file').toBe('{"a":1}')
    expect(after.open.size, 'every descriptor closed after a refusal').toBe(0)
  })

  it('holds the descriptor of each file it made open until the last is made, and closes every one, whether the copy ends or is refused', () => {
    const folder = join(from, PACKAGE_PREFERENCES_DIR)
    writeFileSync(join(folder, 'a.json'), '{"a":1}')
    writeFileSync(join(folder, 'b.json'), '{"a":2}')
    let openAtSecond = -1
    after.create = (path) => {
      if (path !== join(into, PACKAGE_PREFERENCES_DIR, 'b.json')) return
      after.create = undefined
      openAtSecond = after.open.size
    }
    copyPackagePreferences(from, into, ['a.json', 'b.json'])
    expect(after.made).toBe(2)
    expect(openAtSecond, 'the first file\'s descriptor is still open when the second is made').toBe(1)
    expect(after.open.size, 'every descriptor closed once the copy ends').toBe(0)

    const refusing = mkdtempSync(join(root, 'again-'))
    after.create = (path) => {
      if (path !== join(refusing, PACKAGE_PREFERENCES_DIR, 'b.json')) return
      after.create = undefined
      writeFileSync(path, 'planted')
    }
    expect(() => { copyPackagePreferences(from, refusing, ['a.json', 'b.json']) }).toThrow(/EEXIST/)
    expect(after.open.size, 'every descriptor closed after a refusal').toBe(0)
  })

  it('still refuses a file already in the session\'s folder, which is a real collision', () => {
    writeFileSync(join(from, PACKAGE_PREFERENCES_DIR, 'a.json'), '{"values":{}}')
    mkdirSync(join(into, PACKAGE_PREFERENCES_DIR))
    writeFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'), 'already here')
    expect(() => { copyPackagePreferences(from, into, ['a.json']) }).toThrow(/EEXIST/)
    expect(readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'), 'utf8')).toBe('already here')
  })

  it.skipIf(process.platform === 'win32')('refuses a link in place of the session\'s folder, and nothing is written where it points', () => {
    const elsewhere = join(root, 'elsewhere')
    mkdirSync(elsewhere)
    symlinkSync(elsewhere, join(into, PACKAGE_PREFERENCES_DIR), 'dir')
    writeFileSync(join(from, PACKAGE_PREFERENCES_DIR, 'a.json'), '{"values":{}}')
    expect(() => { copyPackagePreferences(from, into, ['a.json']) }).toThrow(/EEXIST/)
    expect(existsSync(join(elsewhere, 'a.json'))).toBe(false)
  })

  it('copies a file that has one name', () => {
    writeFileSync(join(from, PACKAGE_PREFERENCES_DIR, 'a.json'), '{"values":{}}')
    copyPackagePreferences(from, into, ['a.json'])
    expect(readFileSync(join(into, PACKAGE_PREFERENCES_DIR, 'a.json'), 'utf8')).toBe('{"values":{}}')
  })

  it('refuses a file that grew past the bound after it was checked', () => {
    const file = join(from, PACKAGE_PREFERENCES_DIR, 'a.json')
    writeFileSync(file, '{}')
    afterLookAt(file, () => { writeFileSync(file, 'x'.repeat(MAX_PREFERENCE_BYTES + 1)) })
    expect(() => { copyPackagePreferences(from, into, ['a.json']) }).toThrow(new RegExp(String(MAX_PREFERENCE_BYTES)))
  })
})
