import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { bootTimeMs } from '../../../launch/pid-liveness.js'
import { CLOCK_CORRECTED_MS, folderIn, installerRunning, INSTALLING_MAX_MS, markInUse, othersAlive, readReady, takeClaim, writeInstalling, writeOpenAfter } from '../folder.js'
import { temp } from './world.js'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
const folder = (): ReturnType<typeof folderIn> => { const root = temp(); roots.push(root); return folderIn(root) }

describe('the claim', () => {
  it('is held by one living process and given back', () => {
    const at = folder()
    const give = takeClaim(at)
    expect(give).not.toBeNull()
    expect(takeClaim(at)).toBeNull()
    give?.()
    expect(takeClaim(at)).not.toBeNull()
  })

  it('is taken over from a process that is gone, or from a file that says nothing', () => {
    const at = folder()
    takeClaim(at, {}, 2 ** 22 + 1)
    expect(takeClaim(at)).not.toBeNull()
    writeFileSync(at.claim, 'nonsense')
    expect(takeClaim(at)).not.toBeNull()
  })
})

describe('the processes of an install', () => {
  it('are the living ones with the same target, and the dead are forgotten', () => {
    const at = folder()
    markInUse(at, '/a', 2 ** 22 + 1)
    markInUse(at, '/b', process.ppid)
    expect(othersAlive(at, '/a')).toBe(false)
    expect(existsSync(join(at.inUse, `${String(2 ** 22 + 1)}.json`))).toBe(false)
    expect(othersAlive(at, '/b')).toBe(true)
    expect(othersAlive(at, '/b', {}, process.ppid)).toBe(false)
  })

  it('are not taken for gone because the clock was corrected, where there is no boot id', () => {
    const at = folder()
    mkdirSync(at.inUse, { recursive: true })
    writeFileSync(join(at.inUse, 'x.json'), JSON.stringify({ pid: process.ppid, bootTime: bootTimeMs() - CLOCK_CORRECTED_MS + 5000, target: '/a' }))
    expect(othersAlive(at, '/a')).toBe(true)
  })

  it('are gone when their record is of an earlier boot, though the process id is in use again', () => {
    const at = folder()
    mkdirSync(at.inUse, { recursive: true })
    writeFileSync(join(at.inUse, 'x.json'), JSON.stringify({ pid: process.ppid, bootTime: bootTimeMs() - CLOCK_CORRECTED_MS - 5000, target: '/a' }))
    expect(othersAlive(at, '/a')).toBe(false)
    expect(existsSync(join(at.inUse, 'x.json'))).toBe(false)
  })

  it('are gone once they take their record back', () => {
    const at = folder()
    markInUse(at, '/a', process.ppid)()
    expect(othersAlive(at, '/a')).toBe(false)
  })
})

describe('what is read back', () => {
  it('refuses a waiting update whose package is a path', () => {
    const at = folder()
    mkdirSync(at.root, { recursive: true })
    for (const name of ['../x', '/etc/passwd', '.hidden', 'a/b']) {
      writeFileSync(at.ready, JSON.stringify({ version: '2.0.0', kind: 'deb', target: '/opt/Orivon', attempts: 0, package: name }))
      expect(readReady(at)).toBeNull()
    }
  })

  it('takes an installer as running only for so long, and only for this install', () => {
    const at = folder()
    mkdirSync(at.root, { recursive: true })
    writeInstalling(at, { version: '2.0.0', target: '/a' }, process.ppid, 1000)
    expect(installerRunning(at, '/a', {}, 2000)).not.toBeNull()
    expect(installerRunning(at, '/b', {}, 2000)).toBeNull()
    expect(installerRunning(at, '/a', {}, 1001 + INSTALLING_MAX_MS)).toBeNull()
  })
})

describe('what Orivon is to be started with after an installer', () => {
  it('is one argument a line for the script, and a command line in UTF-16 for the installer', () => {
    const at = folder()
    mkdirSync(at.root, { recursive: true })
    writeOpenAfter(at, 'linux', ['--a', 'two words', 'bad\nline'], false)
    expect(readFileSync(at.openAfter, 'utf8')).toBe('--a\ntwo words\n')
    writeOpenAfter(at, 'win32', ['--dir=C:\\A B', 'https://example.org/'], true)
    expect(readFileSync(at.openAfter)).toEqual(Buffer.from('"--dir=C:\\A B" https://example.org/', 'utf16le'))
  })

  it('keeps the arguments with an address over later ones without, and the last address', () => {
    const at = folder()
    mkdirSync(at.root, { recursive: true })
    writeOpenAfter(at, 'linux', ['https://a/'], true)
    writeOpenAfter(at, 'linux', [], false)
    expect(readFileSync(at.openAfter, 'utf8')).toBe('https://a/\n')
    writeOpenAfter(at, 'linux', ['https://b/'], true)
    expect(readFileSync(at.openAfter, 'utf8')).toBe('https://b/\n')
  })

  it('stays short enough for the installer to read whole', () => {
    const at = folder()
    mkdirSync(at.root, { recursive: true })
    writeOpenAfter(at, 'win32', ['--a', `https://a/${'x'.repeat(2000)}`], true)
    expect(readFileSync(at.openAfter, 'utf16le')).toBe('--a')
  })
})
