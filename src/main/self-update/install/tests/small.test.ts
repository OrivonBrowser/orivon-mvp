import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { windowsCommandLine } from '../command-line.js'
import { checkListWith } from '../list-check.js'
import { MARKER_MAX_AGE_MS, takeRestartMarker, writeRestartMarker } from '../restart-marker.js'
import { keys, release, temp } from './world.js'

describe('the Windows command line', () => {
  it('quotes what holds a space or a quote, and doubles the backslashes before one', () => {
    expect(windowsCommandLine(['--a', '--dir=C:\\A B\\', 'say "x"', ''])).toBe('--a "--dir=C:\\A B\\\\" "say \\"x\\"" ""')
  })
})

describe('the list of packages', () => {
  const two = [keys.publicKey, keys.publicKey].map((key) => key.export({ type: 'spki', format: 'pem' }).toString())
  const good = release('2.0.0', { 'a.deb': 'x' })

  it('is read when any of the keys signed those very bytes', () => {
    expect(checkListWith(two)(good.list, good.signature)?.version).toBe('2.0.0')
    expect(checkListWith(two)(Buffer.concat([good.list, Buffer.from(' ')]), good.signature)).toBeNull()
    expect(checkListWith([])(good.list, good.signature)).toBeNull()
  })
})

describe('the keys the install trusts', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules() })

  async function checks (testBuild: boolean): Promise<boolean> {
    vi.resetModules()
    if (testBuild) vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    else vi.unstubAllGlobals()
    vi.stubEnv('ORIVON_TEST_UPDATE_KEY', keys.publicKey.export({ type: 'spki', format: 'pem' }).toString())
    const { builtInListCheck } = await import('../list-check.js')
    const signed = release('2.0.0', { 'a.deb': 'x' })
    return builtInListCheck(signed.list, signed.signature) !== null
  }

  it('include a test build\'s own key, and in an ordinary build do not', async () => {
    expect(await checks(true)).toBe(true)
    expect(await checks(false)).toBe(false)
  })
})

describe('the note to restore after a restart', () => {
  it('is used once, and not when old or odd', () => {
    const dir = temp()
    writeRestartMarker(dir, 1000)
    expect(takeRestartMarker(dir, 2000)).toBe(true)
    expect(takeRestartMarker(dir, 2000)).toBe(false)
    writeRestartMarker(dir, 1000)
    expect(takeRestartMarker(dir, 1001 + MARKER_MAX_AGE_MS)).toBe(false)
    writeFileSync(join(dir, 'restore-after-update'), 'soon')
    expect(takeRestartMarker(dir, 2000)).toBe(false)
    rmSync(dir, { recursive: true })
  })
})
