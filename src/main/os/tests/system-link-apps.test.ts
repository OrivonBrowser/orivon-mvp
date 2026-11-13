import { describe, expect, it, vi } from 'vitest'
import { parseSystemLinkApps, systemLinkApps, testSystemLinkApps } from '../system-link-apps.js'

describe('the program the system hands a scheme to', () => {
  it('asks the system about the scheme and returns the name it gives', async () => {
    const nameFor = vi.fn(async (_scheme: string) => 'Telegram Desktop')
    expect(await systemLinkApps({ nameFor, ownName: () => 'Orivon' })('tg')).toBe('Telegram Desktop')
    expect(nameFor).toHaveBeenCalledWith('tg')
  })

  it('is nobody when the system names nothing, or names the browser itself in whatever spelling it uses', async () => {
    const read = async (name: string): Promise<string | undefined> => await systemLinkApps({ nameFor: async () => name, ownName: () => 'Orivon' })('tg')
    expect(await read('')).toBeUndefined()
    expect(await read('   ')).toBeUndefined()
    expect(await read('Orivon')).toBeUndefined()
    expect(await read('orivon.desktop')).toBeUndefined()
  })

  it('does not turn a system that cannot answer into nobody: the failure reaches the caller, which counts the scheme as held', async () => {
    const failing = systemLinkApps({ nameFor: async () => { throw new Error('xdg-mime: not found') }, ownName: () => 'Orivon' })
    await expect(failing('tg')).rejects.toThrow('xdg-mime: not found')
  })

  it('reads a test build\'s pairs in place of the system, so the machine\'s installed programs never matter', async () => {
    const nameFor = vi.fn(async () => 'Something installed here')
    const read = systemLinkApps({ nameFor, ownName: () => 'Orivon', test: parseSystemLinkApps('tg=Telegram Desktop, OTPAUTH = Authenticator') })
    expect([await read('tg'), await read('otpauth'), await read('steam')]).toEqual(['Telegram Desktop', 'Authenticator', undefined])
    expect(nameFor).not.toHaveBeenCalled()
  })

  it('lets a test build stand a system that cannot say in with the name ?', async () => {
    const read = systemLinkApps({ nameFor: async () => 'unused', ownName: () => 'Orivon', test: parseSystemLinkApps('tg=Telegram Desktop,zoommtg=?') })
    expect(await read('tg')).toBe('Telegram Desktop')
    await expect(read('zoommtg')).rejects.toThrow(/cannot say/)
  })

  it('reads pairs of a scheme and a name, and leaves out whatever is not one', () => {
    expect([...parseSystemLinkApps('tg=Telegram,=Nobody,steam=,noequals,a=b=c')]).toEqual([['tg', 'Telegram'], ['a', 'b=c']])
    expect(parseSystemLinkApps(undefined).size).toBe(0)
    expect(parseSystemLinkApps('').size).toBe(0)
  })

  it('has no pairs outside a test build, whatever the environment says', () => {
    expect(testSystemLinkApps({ ORIVON_TEST_SYSTEM_LINK_APPS: 'tg=Telegram' })).toBeUndefined()
  })
})
