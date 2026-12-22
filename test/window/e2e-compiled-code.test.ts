// The start of a build that carries the main bundle's compiled form, as a package does (ADR-0121): the data is made
// over this build's out/ by the hook's own step, so Electron's real V8 takes it, and removed again afterwards.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { removeShippedFiles, SHIPPED_FILES, shipCompiledCode } from '../../scripts/build/shipped-code.mjs'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const LINE = '[orivon][startup] '
const TEST_TIMEOUT_MS = 150_000

beforeAll(() => { shipCompiledCode({ root, platform: process.platform, arch: process.arch }) })

afterAll(async () => {
  removeShippedFiles(root)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Starts the browser, waits for its start-up line and returns where it says the compiled code came from, with all it printed. */
async function start (): Promise<{ compiled: unknown, output: string }> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  try {
    expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
    const line = (): string | undefined => mainOutput(app).split('\n').find((text) => text.startsWith(LINE))
    expect(await waitFor(() => line() !== undefined, 90_000)).toBe(true)
    const record = JSON.parse((line() as string).slice(LINE.length)) as { compiled?: unknown }
    return { compiled: record.compiled, output: mainOutput(app) }
  } finally {
    await closeElectron(app)
  }
}

it('loads the bundle with the data made for it', async () => {
  const { compiled, output } = await start()
  expect(compiled).toBe('shipped')
  expect(output).not.toContain('shipped compiled code not used')
  expect(output).not.toContain('USE_MAIN_CONTEXT_DEFAULT_LOADER')
  expect(output).not.toContain('uncaught exception')
}, TEST_TIMEOUT_MS)

it('opens all the same with one byte of the data changed, compiling the bundle itself', async () => {
  const path = join(root, SHIPPED_FILES[0] as string)
  const data = readFileSync(path)
  data[data.length - 1] = (data[data.length - 1] as number) ^ 1
  writeFileSync(path, data)
  const { compiled, output } = await start()
  expect(compiled).toBe('folder')
  expect(output).toContain('[orivon] shipped compiled code not used: its data is damaged')
  expect(output).not.toContain('uncaught exception')
}, TEST_TIMEOUT_MS)
