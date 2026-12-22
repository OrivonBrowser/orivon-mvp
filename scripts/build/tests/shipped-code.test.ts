import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shippedCodePaths } from '../../../src/main/launch/shipped-code.js'
import beforePack, { BUNDLE, SHIPPED_FILES, shipCompiledCode } from '../shipped-code.mjs'
import { write } from './build-key.test-helpers.js'

const HOST = { platform: 'linux', arch: 'x64' }
let root = ''

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'orivon-ship-code-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

const earlier = (): void => { for (const file of SHIPPED_FILES) write(root, file, 'of an earlier pack\n') }
const present = (): string[] => SHIPPED_FILES.filter((file) => existsSync(join(root, file)))

describe('shipCompiledCode', () => {
  it('removes and names the same two files the loader reads', () => {
    expect(SHIPPED_FILES).toEqual(Object.values(shippedCodePaths(BUNDLE)))
  })

  it('makes the data for a package of this machine\'s own system and processor, over nothing older', () => {
    earlier()
    const compile = vi.fn(() => { expect(present()).toEqual([]) })
    shipCompiledCode({ root, ...HOST, host: HOST, compile, log: vi.fn() })
    expect(compile).toHaveBeenCalledWith(root)
  })

  it.each([
    ['another system', { platform: 'win32', arch: 'x64' }],
    ['another processor', { platform: 'linux', arch: 'arm64' }]
  ])('writes nothing for %s, removes what an earlier pack left and says so in one line', (_what, target) => {
    earlier()
    const compile = vi.fn()
    const log = vi.fn()
    shipCompiledCode({ root, ...target, host: HOST, compile, log })
    expect(compile).not.toHaveBeenCalled()
    expect(present()).toEqual([])
    expect(log.mock.calls).toEqual([[`[orivon] no compiled code in this package: it is for ${target.platform} ${target.arch}, and this machine is linux x64`]])
  })

  it('is what electron-builder runs before it packs each system and processor', () => {
    const config = readFileSync(new URL('../../../electron-builder.yml', import.meta.url), 'utf8')
    expect(config).toContain('\nbeforePack: ./scripts/build/shipped-code.mjs\n')
    // Arch 4 is `universal`, which no machine is: the hook reads electron-builder's numbers and leaves the package without data.
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    beforePack({ packager: { projectDir: root }, electronPlatformName: process.platform, arch: 4 })
    expect(log.mock.calls[0]?.[0]).toContain(`${process.platform} universal`)
    log.mockRestore()
  })
})
