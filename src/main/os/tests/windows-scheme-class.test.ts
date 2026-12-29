import { describe, expect, it, vi } from 'vitest'
import { mayRegisterScheme, namesFileClass } from '../windows-scheme-class.js'
import type { RegistryRead } from '../windows-scheme-class.js'

/** A registry holding the keys named, each with the values listed; a key not named is absent, and one in `broken` cannot be read. */
function registry (keys: Record<string, string[]>, broken: string[] = []): RegistryRead & ReturnType<typeof vi.fn> {
  return vi.fn(async (key: string, value?: string) => {
    if (broken.includes(key)) return 'unreadable' as const
    const values = keys[key]
    if (values === undefined) return 'absent' as const
    return value === undefined || values.includes(value) ? 'found' as const : 'absent' as const
  })
}

const USER = (scheme: string): string => `HKCU\\Software\\Classes\\${scheme}`
const MACHINE = (scheme: string): string => `HKLM\\Software\\Classes\\${scheme}`

describe('whether a scheme may be registered on Windows', () => {
  it('refuses a class key that is a file type\'s, whichever hive holds it, so what the system runs for those files is never written over', async () => {
    expect(await mayRegisterScheme(registry({ [USER('fixproto')]: [] }), 'fixproto')).toBe(false)
    expect(await mayRegisterScheme(registry({ [MACHINE('fixproto')]: ['(Default)'] }), 'fixproto')).toBe(false)
    expect(await mayRegisterScheme(registry({ [USER('fixproto')]: ['URL Protocol'], [MACHINE('fixproto')]: [] }), 'fixproto'), 'one hive holds a URL scheme and the other a file class').toBe(false)
  })

  it('allows a scheme no class holds, and one whose class is a URL scheme\'s', async () => {
    expect(await mayRegisterScheme(registry({}), 'fixproto')).toBe(true)
    expect(await mayRegisterScheme(registry({ [USER('fixproto')]: ['URL Protocol'] }), 'fixproto')).toBe(true)
    expect(await mayRegisterScheme(registry({ [MACHINE('fixproto')]: ['URL Protocol'] }), 'fixproto')).toBe(true)
    expect(await mayRegisterScheme(registry({ [USER('fixproto')]: ['URL Protocol'], [MACHINE('fixproto')]: ['URL Protocol'] }), 'fixproto')).toBe(true)
  })

  it('reads the two hives for the scheme\'s own key only, and the mark only of a key that exists', async () => {
    const absent = registry({})
    await mayRegisterScheme(absent, 'fixproto')
    expect(absent.mock.calls).toEqual([[USER('fixproto')], [MACHINE('fixproto')]])
    const marked = registry({ [USER('fixproto')]: ['URL Protocol'] })
    await mayRegisterScheme(marked, 'fixproto')
    expect(marked.mock.calls).toEqual([[USER('fixproto')], [USER('fixproto'), 'URL Protocol'], [MACHINE('fixproto')]])
  })

  it('refuses when the registry cannot be read, never reading an unreadable key as an empty place', async () => {
    expect(await mayRegisterScheme(registry({}, [USER('fixproto')]), 'fixproto')).toBe(false)
    expect(await mayRegisterScheme(registry({}, [MACHINE('fixproto')]), 'fixproto')).toBe(false)
    expect(await mayRegisterScheme(registry({ [USER('fixproto')]: ['URL Protocol'] }, [USER('fixproto')]), 'fixproto')).toBe(false)
  })

  it('refuses a name that is a file class or cannot be a class key, without asking the registry', async () => {
    const asked = registry({})
    for (const name of ['exefile', 'folder', 'lnkfile', 'chromehtml', 'msedgehtm', '.exe', 'a\\b', 'a b', '', '1abc', 'FixProto']) expect(await mayRegisterScheme(asked, name), name).toBe(false)
    expect(asked).not.toHaveBeenCalled()
  })

  it('names the classes Windows keeps for file types and browsers', () => {
    for (const name of ['exefile', 'lnkfile', 'batfile', 'cmdfile', 'mscfile', 'htmlfile', 'txtfile', 'folder', 'directory', 'drive', 'chromehtml', 'msedgehtm']) expect(namesFileClass(name), name).toBe(true)
    for (const name of ['fixproto', 'ipfs', 'profile', 'exefiles']) expect(namesFileClass(name), name).toBe(false)
  })
})
