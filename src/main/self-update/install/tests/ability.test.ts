import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { abilityOf } from '../ability.js'
import type { AbilityInput } from '../ability.js'
import { packageName } from '../names.js'
import type { Facts } from '../place.js'

const linux = (over: Partial<Facts> = {}): Facts => ({ platform: 'linux', arch: 'x64', packaged: true, store: false, execPath: '/opt/Orivon/orivon', appImage: undefined, ...over })

async function ask (facts: Facts, over: { exists?: string[], writable?: boolean, deb?: boolean } = {}): Promise<string> {
  const input: AbilityInput = {
    facts,
    disk: { exists: (path) => (over.exists ?? []).includes(path), canCreateIn: () => over.writable ?? true, isWritableFile: () => over.writable ?? true },
    debOwned: async () => over.deb ?? false,
    programFolders: ['C:\\Program Files', '', 'C:\\Program Files (x86)']
  }
  const able = await abilityOf(input)
  return able.ok ? `${able.kind} ${able.packageName('2.0.0')}` : able.reason
}

const deb = ['/opt/Orivon/resources/orivon-install-update', '/usr/bin/pkexec']
const uninstaller = (folder: string): string[] => [`${folder}\\Uninstall Orivon.exe`]
const win = (folder: string): Facts => linux({ platform: 'win32', execPath: `${folder}\\Orivon.exe` })
const mac = (bundle: string, arch = 'arm64'): Facts => linux({ platform: 'darwin', arch, execPath: `${bundle}/Contents/MacOS/Orivon` })

describe('how this copy can be replaced', () => {
  it.each([
    ['the Store', linux({ store: true }), {}, 'store'],
    ['a run from source', linux({ packaged: false }), {}, 'source'],
    ['an AppImage', linux({ appImage: '/home/a/Orivon.AppImage' }), {}, 'appimage Orivon-2.0.0-x86_64.AppImage'],
    ['an AppImage in a read-only folder', linux({ appImage: '/x/Orivon.AppImage' }), { writable: false }, 'not-writable'],
    ['the unpacked install', linux({ execPath: '/h/lib/app/orivon' }), { exists: ['/h/lib/app/AppRun'] }, 'unpacked Orivon-2.0.0-x86_64.AppImage'],
    ['the .deb', linux(), { exists: deb, deb: true }, 'deb orivon_2.0.0_amd64.deb'],
    ['the .deb without its helper', linux(), { exists: ['/usr/bin/pkexec'], deb: true }, 'unsupported'],
    ['another package manager', linux(), { exists: deb }, 'managed'],
    ['a folder of its own', linux({ execPath: '/home/a/orivon/orivon' }), {}, 'unsupported'],
    ['another processor on Linux', linux({ arch: 'arm64', appImage: '/x/O.AppImage' }), {}, 'unsupported'],
    ['the Windows installer', win('C:\\Users\\a\\Orivon'), { exists: uninstaller('C:\\Users\\a\\Orivon') }, 'nsis Orivon-Setup-2.0.0-x64.exe'],
    ['an install for all users', win('C:\\Program Files\\Orivon'), { exists: uninstaller('C:\\Program Files\\Orivon') }, 'not-writable'],
    ['a Windows copy the installer did not make', win('D:\\Orivon'), {}, 'unsupported'],
    ['a Mac app', mac('/Applications/Orivon.app'), {}, 'mac Orivon-2.0.0-arm64.dmg'],
    ['a Mac app on Intel', mac('/Applications/Orivon.app', 'x64'), {}, 'mac Orivon-2.0.0-x64.dmg'],
    ['a translocated Mac app', mac('/private/var/folders/x/AppTranslocation/y/Orivon.app'), {}, 'not-writable'],
    ['a Mac program outside a bundle', linux({ platform: 'darwin', execPath: '/usr/local/bin/orivon' }), {}, 'unsupported']
  ])('%s', async (_name, facts, disk, expected) => {
    expect(await ask(facts, disk)).toBe(expected)
  })
})

describe('package names', () => {
  const builder = readFileSync(new URL('../../../../../electron-builder.yml', import.meta.url), 'utf8')
  const pattern = (section: string): string => new RegExp(`^${section}:\\n(?:(?:  .*|)\\n)*?  artifactName: (.*)$`, 'm').exec(builder)?.[1] ?? ''
  const fill = (text: string, arch: string, ext: string): string =>
    text.replaceAll('${productName}', 'Orivon').replaceAll('${version}', '2.0.0').replaceAll('${arch}', arch).replaceAll('${ext}', ext)

  it('are the ones electron-builder.yml gives the files', () => {
    expect(packageName('appimage', '2.0.0', 'x64')).toBe(fill(pattern('appImage'), 'x86_64', 'AppImage'))
    expect(packageName('nsis', '2.0.0', 'x64')).toBe(fill(pattern('nsis'), 'x64', 'exe'))
    expect(packageName('mac', '2.0.0', 'arm64')).toBe(fill(pattern('dmg'), 'arm64', 'dmg'))
    // The .deb keeps electron-builder's own name.
    expect(pattern('deb')).toBe('')
    expect(packageName('deb', '2.0.0', 'x64')).toBe('orivon_2.0.0_amd64.deb')
  })
})
