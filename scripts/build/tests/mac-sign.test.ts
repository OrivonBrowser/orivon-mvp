import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { signWith, withBareEntitlements } from '../mac-sign.mjs'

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

describe('signWith', () => {
  it('signs once with the options it was given and the Bare runtime\'s entitlements added', async () => {
    const sign = vi.fn(async (_options: { app: string, optionsForFile: (path: string) => { entitlements?: string } }) => 'signed')
    expect(await signWith(sign)({ app: '/x/Orivon.app', identity: 'Developer ID', optionsForFile: base } as never)).toBe('signed')
    expect(sign).toHaveBeenCalledTimes(1)
    expect(sign.mock.calls[0]?.[0]).toMatchObject({ app: '/x/Orivon.app', identity: 'Developer ID' })
    expect(sign.mock.calls[0]?.[0].optionsForFile(BARE).entitlements).toBe(join(root, 'build', 'entitlements.bare.mac.plist'))
  })

  it('tries again after a failure, as electron-builder does, and gives up on the fourth', async () => {
    const waits: number[] = []
    const wait = async (ms: number): Promise<void> => { waits.push(ms) }
    const flaky = vi.fn().mockRejectedValueOnce(new Error('timestamp service is not available')).mockResolvedValue('signed')
    expect(await signWith(flaky, wait)({ optionsForFile: base } as never)).toBe('signed')
    expect(flaky).toHaveBeenCalledTimes(2)
    const broken = vi.fn().mockRejectedValue(new Error('no identity'))
    await expect(signWith(broken, wait)({ optionsForFile: base } as never)).rejects.toThrow('no identity')
    expect(broken).toHaveBeenCalledTimes(4)
    expect(waits).toEqual([5000, 5000, 10_000, 15_000])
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
