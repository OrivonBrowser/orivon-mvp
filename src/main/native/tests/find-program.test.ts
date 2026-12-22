import { describe, expect, it } from 'vitest'
import { changeableByOthers, placesOf } from '../find-program.js'
import { childEnvironment } from '../child-env.js'
import { formatOf } from '../executable-format.js'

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

describe('the environment of a program', () => {
  it('is the short list and the declared names', () => {
    const env = childEnvironment({ PATH: '/bin', ANTHROPIC_API_KEY: 'secret', LD_PRELOAD: '/x', WANTED: '1' }, 'linux', ['WANTED'])
    expect(env).toEqual({ PATH: '/bin', WANTED: '1' })
  })
})
