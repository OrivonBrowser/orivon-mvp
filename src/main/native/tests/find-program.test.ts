import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { changeableByOthers, findProgram, isInside, leadsToShare, placesOf } from '../find-program.js'
import { childEnvironment } from '../child-env.js'
import { formatOf } from '../executable-format.js'
import { ELF_EXECUTABLE, SCRIPT_SHIM } from './header-vectors.js'

describe('the file of a declared program', () => {
  it('is refused when another user owns it or a folder above it, or others can write it', () => {
    const owners = [1000, 0]
    expect(changeableByOthers({ uid: 1001, mode: 0o755 }, [], owners)).toBe('not-yours')
    expect(changeableByOthers({ uid: 1000, mode: 0o755 }, [{ uid: 1001, mode: 0o755 }], owners)).toBe('not-yours')
    expect(changeableByOthers({ uid: 1000, mode: 0o775 }, [], owners)).toBe('writable-by-others')
    expect(changeableByOthers({ uid: 0, mode: 0o755 }, [{ uid: 0, mode: 0o777 }], owners)).toBe('writable-by-others')
    expect(changeableByOthers({ uid: 1000, mode: 0o755 }, [{ uid: 0, mode: 0o1777 }], owners)).toBeUndefined()
  })

  it('is judged by its bytes, so a script is no program', () => {
    expect(formatOf(new TextEncoder().encode('#!/bin/sh\necho no, this is not a program at all\n'))).toBeUndefined()
  })

  it('is looked for in the declared folders first, then the search path, with .exe on Windows', () => {
    expect(placesOf('claude', ['~/.local/bin'], { platform: 'linux', env: { PATH: '/usr/bin:relative' }, home: '/home/p' })).toEqual(['/home/p/.local/bin/claude', '/usr/bin/claude'])
    expect(placesOf('claude', [], { platform: 'win32', env: { Path: 'C:\\tools' }, home: 'C:\\Users\\p' })).toEqual(['C:\\tools\\claude.exe'])
  })
})

describe('where a program is looked for on Windows', () => {
  const windows = { platform: 'win32' as const, home: 'C:\\Users\\p' }

  it('takes a declared folder only under home or on a named drive, never on the root of the current drive or on another computer', () => {
    const places = ['~/.local/bin', 'D:/tools', '/opt/homebrew/bin', '/usr/local/bin', '//host/share', '/\\host\\share']
    expect(placesOf('claude', places, { ...windows, env: {} })).toEqual(['C:\\Users\\p\\.local\\bin\\claude.exe', 'D:\\tools\\claude.exe'])
  })

  it('drops a search-path folder with no drive, and keeps one the person put on a share', () => {
    expect(placesOf('claude', [], { ...windows, env: { Path: '\\tools;/opt/bin;C:\\tools;\\\\server\\apps' } })).toEqual(['C:\\tools\\claude.exe', '\\\\server\\apps\\claude.exe'])
  })

  it('tells a link that leads to another computer', () => {
    expect(leadsToShare('C:\\tools\\claude.exe', '\\\\host\\share\\claude.exe')).toBe(true)
    expect(leadsToShare('\\\\server\\apps\\claude.exe', '\\\\server\\apps\\claude.exe')).toBe(false)
    expect(leadsToShare('C:\\tools\\claude.exe', 'D:\\claude.exe')).toBe(false)
  })
})

describe('whether a program is in a folder', () => {
  it('is read from the path the system spells out, so a short name of the folder is the folder', () => {
    const spell = (path: string): string => path.replace('downlo~1', 'Downloads')
    const web = join('/home/p', 'Downloads')
    expect(isInside(join('/home/p', 'downlo~1', 'prog.exe'), [web], 'win32', spell)).toBe(true)
    expect(isInside(join('/home/p', 'Downloads2', 'prog.exe'), [web], 'win32', spell)).toBe(false)
  })
})

describe('the environment of a program', () => {
  it('is the short list and the declared names', () => {
    const env = childEnvironment({ PATH: '/bin', ANTHROPIC_API_KEY: 'secret', LD_PRELOAD: '/x', WANTED: '1' }, 'linux', ['WANTED'])
    expect(env).toEqual({ PATH: '/bin', WANTED: '1' })
  })
})

describe('who may change the program and the folders above it', () => {
  const ME = 1000
  const OWNERS = [ME, 0]
  const file = (uid: number, mode: number): { uid: number, mode: number } => ({ uid, mode })
  const GOOD = [file(ME, 0o755), file(0, 0o755)]

  it('passes a program of the person or of root that no one else can write, and the folders a package manager shares with the administrators', () => {
    expect(changeableByOthers(file(ME, 0o755), GOOD, OWNERS)).toBeUndefined()
    expect(changeableByOthers(file(0, 0o755), GOOD, OWNERS)).toBeUndefined()
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o775), file(0, 0o775), file(0, 0o755)], OWNERS)).toBeUndefined()
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o700), file(0, 0o1777)], OWNERS), 'sticky').toBeUndefined()
  })

  it('refuses another user\'s, saying whose it is before who else can write it, and every mode a group or anyone can write', () => {
    expect(changeableByOthers(file(ME + 1, 0o777), [], OWNERS)).toBe('not-yours')
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o755), file(ME + 1, 0o755)], OWNERS)).toBe('not-yours')
    for (const mode of [0o775, 0o664, 0o757, 0o666, 0o777, 0o722]) expect(changeableByOthers(file(ME, mode), GOOD, OWNERS), mode.toString(8)).toBe('writable-by-others')
    expect(changeableByOthers(file(ME, 0o755), [file(ME, 0o755), file(0, 0o757)], OWNERS)).toBe('writable-by-others')
  })
})

describe.skipIf(process.platform === 'win32')('findProgram, on real files', () => {
  let dir: string
  beforeEach(() => { dir = realpathSync(mkdtempSync(join(tmpdir(), 'orivon-finder-'))) })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  const ELF = Buffer.concat([ELF_EXECUTABLE, Buffer.alloc(4096)])
  const put = (path: string, content: Buffer = ELF, mode = 0o755): string => {
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
    chmodSync(path, mode)
    return path
  }
  const find = (more: { uid?: number, path?: string } = {}) => findProgram('prog', [join(dir, 'place')], { platform: 'linux', env: { PATH: more.path ?? '' }, home: dir, rootUids: [0, statSync('/').uid], ...(more.uid === undefined ? {} : { uid: more.uid }) })

  it('goes on past a script to a native program elsewhere on the search path, and refuses when only the script is there', () => {
    put(join(dir, 'place', 'prog'), Buffer.concat([SCRIPT_SHIM, Buffer.alloc(64)]))
    expect(find()).toEqual({ ok: false, code: 'not-native' })
    const real = put(join(dir, 'tools', 'prog'))
    expect(find({ path: `${join(dir, 'tools')}:relative` })).toMatchObject({ ok: true, program: { real } })
  })

  it('refuses a program in a folder websites can put files into, and takes one beside it', () => {
    const web = join(dir, 'web')
    put(join(web, 'place', 'prog'))
    const deps = { platform: 'linux' as const, env: { PATH: '' }, home: dir, rootUids: [0, statSync('/').uid], webFolders: [web] }
    expect(findProgram('prog', [join(web, 'place')], deps)).toEqual({ ok: false, code: 'web-folder' })
    const real = put(join(dir, 'webby', 'prog'))
    expect(findProgram('prog', [join(web, 'place'), join(dir, 'webby')], deps)).toMatchObject({ ok: true, program: { real } })
    symlinkSync(join(web, 'place', 'prog'), join(dir, 'webby', 'linked'))
    expect(findProgram('linked', [join(dir, 'webby')], deps)).toEqual({ ok: false, code: 'web-folder' })
  })

  it.skipIf(process.getuid?.() === 0)('refuses a program that belongs to another user', () => {
    put(join(dir, 'place', 'prog'))
    expect(find({ uid: (process.getuid?.() ?? 1) + 1 })).toEqual({ ok: false, code: 'not-yours' })
  })

  it('refuses a program its group can write, one in a folder anyone can write, and one that cannot be started', () => {
    const place = put(join(dir, 'place', 'prog'), ELF, 0o775)
    expect(find()).toEqual({ ok: false, code: 'writable-by-others' })
    chmodSync(place, 0o644)
    expect(find()).toEqual({ ok: false, code: 'not-runnable' })
    chmodSync(place, 0o755)
    chmodSync(join(dir, 'place'), 0o777)
    expect(find()).toEqual({ ok: false, code: 'writable-by-others' })
    chmodSync(join(dir, 'place'), 0o1777)
    expect(find()).toMatchObject({ ok: true })
  })

  it('judges the folders of the file a link leads to, not those of the link', () => {
    const target = put(join(dir, 'real', 'prog'))
    mkdirSync(join(dir, 'place'))
    symlinkSync(target, join(dir, 'place', 'prog'))
    expect(find()).toMatchObject({ ok: true, program: { real: target } })
    chmodSync(join(dir, 'real'), 0o777)
    expect(find()).toEqual({ ok: false, code: 'writable-by-others' })
  })
})
