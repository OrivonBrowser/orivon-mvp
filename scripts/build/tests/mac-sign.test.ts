import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { afterSign, bareRuntimeRecord, signWith, withBareEntitlements } from '../mac-sign.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const BARE = '/build/release/mac-arm64/Orivon.app/Contents/Resources/bare-runtime/darwin-arm64/bare'
const base = (filePath: string): { entitlements: string, hardenedRuntime: boolean } => ({ entitlements: filePath.endsWith('Orivon') ? 'app.plist' : 'inherit.plist', hardenedRuntime: true })

describe('withBareEntitlements', () => {
  it('gives the Bare runtime\'s program its own entitlements and every other file what electron-builder chose', () => {
    const options = withBareEntitlements(base)
    expect(options(BARE)).toEqual({ entitlements: join(root, 'build', 'entitlements.bare.mac.plist'), hardenedRuntime: true })
    expect(options(BARE.replace('darwin-arm64', 'darwin-x64'))).toMatchObject({ entitlements: join(root, 'build', 'entitlements.bare.mac.plist') })
    expect(options('/build/release/mac-arm64/Orivon.app/Contents/MacOS/Orivon')).toEqual({ entitlements: 'app.plist', hardenedRuntime: true })
    expect(options('/build/release/mac-arm64/Orivon.app/Contents/Resources/bare-runtime/darwin-arm64/LICENSE')).toEqual({ entitlements: 'inherit.plist', hardenedRuntime: true })
    expect(options('/build/release/mac-arm64/Orivon.app/Contents/Resources/other/bare-runtime/darwin-arm64/bare.js')).toEqual({ entitlements: 'inherit.plist', hardenedRuntime: true })
  })

  it('answers the Bare runtime\'s entitlements even when electron-builder gave no per-file options', () => {
    expect(withBareEntitlements(undefined)(BARE)).toEqual({ entitlements: join(root, 'build', 'entitlements.bare.mac.plist') })
    expect(withBareEntitlements(undefined)('/x/Orivon.app/Contents/MacOS/Orivon')).toEqual({})
  })
})

const unchecked = { check: () => {}, record: () => {} }

describe('signWith', () => {
  it('signs once with the options it was given and the Bare runtime\'s entitlements added', async () => {
    const sign = vi.fn(async (_options: { app: string, optionsForFile: (path: string) => { entitlements?: string } }) => 'signed')
    expect(await signWith(sign, undefined, unchecked)({ app: '/x/Orivon.app', identity: 'Developer ID', optionsForFile: base } as never)).toBe('signed')
    expect(sign).toHaveBeenCalledTimes(1)
    expect(sign.mock.calls[0]?.[0]).toMatchObject({ app: '/x/Orivon.app', identity: 'Developer ID' })
    expect(sign.mock.calls[0]?.[0].optionsForFile(BARE).entitlements).toBe(join(root, 'build', 'entitlements.bare.mac.plist'))
  })

  it('tries again after a failure, as electron-builder does, and gives up on the fourth', async () => {
    const waits: number[] = []
    const wait = async (ms: number): Promise<void> => { waits.push(ms) }
    const flaky = vi.fn().mockRejectedValueOnce(new Error('timestamp service is not available')).mockResolvedValue('signed')
    expect(await signWith(flaky, wait, unchecked)({ optionsForFile: base } as never)).toBe('signed')
    expect(flaky).toHaveBeenCalledTimes(2)
    const broken = vi.fn().mockRejectedValue(new Error('no identity'))
    await expect(signWith(broken, wait, unchecked)({ optionsForFile: base } as never)).rejects.toThrow('no identity')
    expect(broken).toHaveBeenCalledTimes(4)
    expect(waits).toEqual([5000, 5000, 10_000, 15_000])
  })
})

describe('the Bare runtime\'s record around signing', () => {
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
  const pin = { targets: [{ platform: 'darwin', arch: 'arm64', bytes: 6, sha256: sha('pinned') }] }

  function appWith (content: string): { out: string, app: string, folder: string } {
    const out = mkdtempSync(join(tmpdir(), 'orivon-mac-sign-'))
    const app = join(out, 'Orivon.app')
    const folder = join(app, 'Contents', 'Resources', 'bare-runtime', 'darwin-arm64')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'bare'), content)
    return { out, app, folder }
  }

  it('records the signed file once the program is signed and before the app is, the retries included', async () => {
    const { app, folder } = appWith('pinned')
    const seen: boolean[] = []
    let attempts = 0
    const sign = async (options: { optionsForFile: (path: string) => unknown }): Promise<string> => {
      options.optionsForFile(join(folder, 'bare'))
      seen.push(existsSync(join(folder, 'signed.json')))
      writeFileSync(join(folder, 'bare'), 'pinned and signed')
      options.optionsForFile(app)
      if (attempts++ === 0) throw new Error('timestamp service is not available')
      return 'signed'
    }

    await signWith(sign, async () => {}, bareRuntimeRecord(pin))({ app, optionsForFile: base } as never)

    expect(seen[0]).toBe(false)
    expect(JSON.parse(readFileSync(join(folder, 'signed.json'), 'utf8'))).toEqual({ bytes: 17, sha256: sha('pinned and signed') })
  })

  it('refuses to sign a program that is not the pinned one, and an app with none', async () => {
    const sign = vi.fn()
    await expect(signWith(sign, undefined, bareRuntimeRecord(pin))({ app: appWith('other!').app } as never)).rejects.toThrow('not the Bare runtime the pin names for darwin-arm64')
    await expect(signWith(sign, undefined, bareRuntimeRecord(pin))({ app: join(tmpdir(), 'none.app') } as never)).rejects.toThrow('holds no Bare runtime program')
    expect(sign).not.toHaveBeenCalled()
  })

  it('is what electron-builder runs after signing: a build asked to be signed and left unsigned fails', async () => {
    const { out, folder } = appWith('pinned')
    const context = (forceCodeSigning: boolean, electronPlatformName = 'darwin'): never =>
      ({ electronPlatformName, appOutDir: out, packager: { forceCodeSigning, appInfo: { productFilename: 'Orivon' } } }) as never

    await expect(afterSign(context(true))).rejects.toThrow('no signing identity was found')
    await expect(afterSign(context(false))).resolves.toBeUndefined()
    await expect(afterSign(context(true, 'win32'))).resolves.toBeUndefined()
    writeFileSync(join(folder, 'signed.json'), '{}')
    await expect(afterSign(context(true))).resolves.toBeUndefined()
    expect(readFileSync(join(root, 'electron-builder.yml'), 'utf8')).toMatch(/^afterSign: \.\/scripts\/build\/mac-sign\.mjs$/m)
  })
})

describe('the entitlements of the Bare runtime', () => {
  const plist = (name: string): string => readFileSync(join(root, 'build', name), 'utf8')
  const keys = (text: string): string[] => [...text.matchAll(/<key>([^<]+)<\/key>/g)].map((match) => match[1] ?? '')

  it('keep what the app has for V8 and add only library validation off', () => {
    const app = keys(plist('entitlements.mac.plist'))
    const bare = keys(plist('entitlements.bare.mac.plist'))
    expect(bare).toEqual(expect.arrayContaining(['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory']))
    expect(bare.filter((key) => !app.includes(key))).toEqual(['com.apple.security.cs.disable-library-validation'])
    expect(app).not.toContain('com.apple.security.cs.disable-library-validation')
  })

  it('are the ones electron-builder.yml signs the app with, through this file', () => {
    const config = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
    expect(config).toMatch(/^ {2}sign: \.\/scripts\/build\/mac-sign\.mjs$/m)
  })
})

describe('Windows signing', () => {
  it('leaves the Bare runtime\'s program as pinned, whatever certificate is set, and signs other programs', () => {
    const yaml = readFileSync(join(root, 'electron-builder.yml'), 'utf8')
    expect(yaml).toMatch(/^ {2}signExts:\n {4}- '!bare\.exe'$/m)
    const load = createRequire(import.meta.url)
    // The package's index first: its modules import each other, and the packager alone meets them half loaded.
    load('app-builder-lib')
    const { WinPackager } = load('app-builder-lib/out/winPackager.js') as { WinPackager: { prototype: { shouldSignFile (this: unknown, file: string, fallback: boolean): boolean } } }
    const signs = (file: string): boolean => WinPackager.prototype.shouldSignFile.call({ platformSpecificBuildOptions: { signExts: ['!bare.exe'] } }, file, true)
    expect(signs('C:\\out\\resources\\bare-runtime\\win32-x64\\bare.exe')).toBe(false)
    expect(signs('C:\\out\\Orivon.exe')).toBe(true)
  })
})
