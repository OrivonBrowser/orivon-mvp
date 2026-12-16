import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The runner over a stand-in for Electron and for the tools it runs, so what it asks of the system can be read from the calls it makes.
const system = vi.hoisted(() => ({
  setAsDefaultProtocolClient: vi.fn((_protocol: string, _path?: string, _args?: string[]) => true),
  isDefaultProtocolClient: vi.fn((_protocol: string) => false),
  getApplicationInfoForProtocol: vi.fn(async (_url: string) => ({ path: '', name: '', icon: undefined })),
  /** What a tool prints, by the tool and its first argument; an entry that is an error code fails with it. */
  tools: new Map<string, string | number>(),
  run: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getAppPath: () => '/opt/orivon/resources/app',
    setAsDefaultProtocolClient: system.setAsDefaultProtocolClient,
    isDefaultProtocolClient: system.isDefaultProtocolClient,
    getApplicationInfoForProtocol: system.getApplicationInfoForProtocol
  },
  shell: { openExternal: vi.fn(async () => {}) }
}))

vi.mock('node:child_process', () => ({
  execFile: (tool: string, args: string[], _options: unknown, done: (error: unknown, result?: { stdout: string, stderr: string }) => void) => {
    system.run(tool, args)
    const answer = system.tools.get(`${tool} ${args.join(' ')}`)
    if (typeof answer === 'number') done(Object.assign(new Error('failed'), { code: answer }))
    else if (answer === undefined) done(Object.assign(new Error('failed'), { code: 1 }))
    else done(null, { stdout: answer, stderr: '' })
  }
}))

const { defaultBrowserHost } = await import('../default-browser-runner.js')

const platformOf = (value: NodeJS.Platform): void => { Object.defineProperty(process, 'platform', { value, configurable: true }) }
const realPlatform = process.platform
const realAppImage = process.env['APPIMAGE']

beforeEach(() => {
  system.setAsDefaultProtocolClient.mockClear()
  system.isDefaultProtocolClient.mockClear()
  system.getApplicationInfoForProtocol.mockClear()
  system.run.mockClear()
  system.tools.clear()
  delete process.env['APPIMAGE']
})

afterEach(() => {
  platformOf(realPlatform)
  if (realAppImage !== undefined) process.env['APPIMAGE'] = realAppImage
})

describe('the system host: registering a scheme', () => {
  it('on Windows gives a scheme the `--` that ends the switches before the link, as the installer\'s own commands have', async () => {
    platformOf('win32')
    await defaultBrowserHost.setDefault('fixproto')
    expect(system.setAsDefaultProtocolClient.mock.calls).toEqual([['fixproto', process.execPath, ['--']]])
  })

  it('leaves the web protocols and the other systems to Electron\'s own registration', async () => {
    platformOf('win32')
    await defaultBrowserHost.setDefault('https')
    platformOf('darwin')
    await defaultBrowserHost.setDefault('fixproto')
    platformOf('linux')
    await defaultBrowserHost.setDefault('fixproto')
    expect(system.setAsDefaultProtocolClient.mock.calls).toEqual([['https'], ['fixproto'], ['fixproto']])
  })
})

describe('the system host: reading who holds a scheme', () => {
  it('on an installed Linux build runs the tool apart from the main thread for a scheme, never Electron\'s check, which waits for it', async () => {
    platformOf('linux')
    system.tools.set('xdg-settings check default-url-scheme-handler fixproto orivon.desktop', 'yes\n')
    expect(await defaultBrowserHost.isDefault('fixproto')).toBe(true)
    expect(await defaultBrowserHost.isDefault('fixdocs')).toBe(false)
    expect(system.run.mock.calls).toEqual([
      ['xdg-settings', ['check', 'default-url-scheme-handler', 'fixproto', 'orivon.desktop']],
      ['xdg-settings', ['check', 'default-url-scheme-handler', 'fixdocs', 'orivon.desktop']]
    ])
    expect(system.isDefaultProtocolClient).not.toHaveBeenCalled()
  })

  it('keeps Electron\'s check for the web protocols', async () => {
    platformOf('linux')
    await defaultBrowserHost.isDefault('https')
    expect(system.isDefaultProtocolClient.mock.calls).toEqual([['https']])
    expect(system.run).not.toHaveBeenCalled()
  })
})

describe('the system host: whether Windows may take a scheme', () => {
  const user = (scheme: string): string => `reg query HKCU\\Software\\Classes\\${scheme}`
  const machine = (scheme: string): string => `reg query HKLM\\Software\\Classes\\${scheme}`

  it('asks the registry on Windows, refusing a class that is not a URL scheme\'s and allowing an absent one and one that carries the mark', async () => {
    platformOf('win32')
    expect(await defaultBrowserHost.mayRegister?.('fixproto'), 'no class of the name').toBe(true)
    system.tools.set(user('fixproto'), 'HKEY_CURRENT_USER\\Software\\Classes\\fixproto')
    expect(await defaultBrowserHost.mayRegister?.('fixproto'), 'a class without the mark').toBe(false)
    system.tools.set(`${user('fixproto')} /v URL Protocol`, 'URL Protocol    REG_SZ')
    expect(await defaultBrowserHost.mayRegister?.('fixproto'), 'a class with it').toBe(true)
    system.tools.set(machine('fixproto'), 'HKEY_LOCAL_MACHINE\\Software\\Classes\\fixproto')
    expect(await defaultBrowserHost.mayRegister?.('fixproto'), 'a machine class without it').toBe(false)
    system.tools.set(user('exefile'), 'HKEY_CURRENT_USER\\Software\\Classes\\exefile')
    system.tools.set(`${user('exefile')} /v URL Protocol`, 'URL Protocol    REG_SZ')
    expect(await defaultBrowserHost.mayRegister?.('exefile'), 'a name of a file class').toBe(false)
  })

  it('refuses when the registry tool fails in any way but saying the key is not there', async () => {
    platformOf('win32')
    system.tools.set(user('fixproto'), 5)
    expect(await defaultBrowserHost.mayRegister?.('fixproto')).toBe(false)
  })

  it('asks nothing on the other systems', async () => {
    for (const platform of ['linux', 'darwin'] as const) {
      platformOf(platform)
      expect(await defaultBrowserHost.mayRegister?.('fixproto')).toBe(true)
    }
    expect(system.run).not.toHaveBeenCalled()
  })
})
