import { describe, expect, it, vi } from 'vitest'
import { parseSystemLinkApps, systemLinkApps, testSystemLinkApps } from '../system-link-apps.js'

describe('the program the system hands a scheme to', () => {
  it('asks the system about the scheme as an address and returns the name it gives', () => {
    const nameFor = vi.fn((_url: string) => 'Telegram Desktop')
    expect(systemLinkApps({ nameFor, ownName: () => 'Orivon' })('tg')).toBe('Telegram Desktop')
    expect(nameFor).toHaveBeenCalledWith('tg://')
  })

  it('is nobody when the system names nothing, or names the browser itself in whatever spelling it uses', () => {
    const read = (name: string): string | undefined => systemLinkApps({ nameFor: () => name, ownName: () => 'Orivon' })('tg')
    expect(read('')).toBeUndefined()
    expect(read('   ')).toBeUndefined()
    expect(read('Orivon')).toBeUndefined()
    expect(read('orivon.desktop')).toBeUndefined()
  })

  it('reads a test build\'s pairs in place of the system, so the machine\'s installed programs never matter', () => {
    const nameFor = vi.fn(() => 'Something installed here')
    const read = systemLinkApps({ nameFor, ownName: () => 'Orivon', test: parseSystemLinkApps('tg=Telegram Desktop, OTPAUTH = Authenticator') })
    expect([read('tg'), read('otpauth'), read('steam')]).toEqual(['Telegram Desktop', 'Authenticator', undefined])
    expect(nameFor).not.toHaveBeenCalled()
  })

  it('reads pairs of a scheme and a name, and leaves out whatever is not one', () => {
    expect([...parseSystemLinkApps('tg=Telegram,=Nobody,steam=,noequals,a=b=c')]).toEqual([['tg', 'Telegram'], ['a', 'b=c']])
    expect(parseSystemLinkApps(undefined).size).toBe(0)
  })

  it('has no pairs outside a test build, whatever the environment says', () => {
    expect(testSystemLinkApps({ ORIVON_TEST_SYSTEM_LINK_APPS: 'tg=Telegram' })).toBeUndefined()
  })
})
