import { describe, expect, it } from 'vitest'
import { rowArgs } from '../eth-canary.mjs'
import { openSites, profileEnv } from '../eth-canary-packaged.mjs'
import { nsisArgs, packageFor, versionCommand } from '../install-package.mjs'

describe('a canary row on an installed package', () => {
  it('runs the package instead of the source spec', () => {
    expect(rowArgs('/opt/Orivon/orivon')).toEqual(['scripts/run/run-headless.mjs', 'node', 'scripts/ci/eth-canary-packaged.mjs', '/opt/Orivon/orivon'])
    expect(rowArgs(undefined)).toContain('vitest')
  })

  it('opens every site and tries one that did not show once more', async () => {
    let tries = 0
    const sites = await openSites([{ name: 'a.eth' }, { name: 'b.eth' }], async () => ({ ok: ++tries > 1, ms: tries }))
    expect(sites.map((site: { attempts: unknown[] }) => site.attempts.length)).toEqual([2, 1])
  })

  it('leaves HOME on macOS, where the keychain is found under it', () => {
    expect(Object.keys(profileEnv('/tmp/Użytkownik', 'darwin'))).toEqual(['TMPDIR'])
  })

  it('puts every folder a program is told of under the letters of the person\'s name', () => {
    const env = profileEnv('/tmp/Użytkownik Ünï 用户', 'win32') as Record<string, string>
    for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMPDIR']) expect(env[name]).toContain('Użytkownik Ünï 用户')
  })
})

describe('installing a package', () => {
  it('keeps the folder switch last and unquoted', () => {
    expect(nsisArgs('setup.exe', 'C:\\a b\\Orivon')).toEqual({ file: 'setup.exe', args: ['/S', '/D=C:\\a b\\Orivon'], options: { windowsVerbatimArguments: true } })
  })

  it('asks each system for the version of the program it put in place', () => {
    expect(versionCommand('darwin', '/Applications/Orivon.app/Contents/MacOS/Orivon').args).toContain('/Applications/Orivon.app/Contents/Info')
    expect(versionCommand('win32', "C:\\a'b\\Orivon.exe").args.at(-1)).toContain("a''b")
  })

  it('picks the one package of this system and processor', () => {
    const names = ['Orivon-0.1.1-arm64.dmg', 'Orivon-0.1.1-x64.dmg', 'Orivon-Setup-0.1.1-x64.exe', 'orivon_0.1.1_amd64.deb']
    expect(packageFor(names, 'darwin', 'x64')).toBe('Orivon-0.1.1-x64.dmg')
    expect(packageFor(names, 'darwin', 'arm64')).toBe('Orivon-0.1.1-arm64.dmg')
    expect(packageFor(names, 'win32', 'arm64')).toBe('Orivon-Setup-0.1.1-x64.exe')
    expect(() => packageFor([], 'linux', 'x64')).toThrow('linux')
  })
})
