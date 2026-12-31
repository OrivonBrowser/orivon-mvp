// A sandboxed preload's `require()` loads no file beside it, so what a preload loads with `import()` has to be in the preload
// itself: the child host's was the shell, and `/bin/sh` in a forked child was then not found.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build, type Plugin } from 'vite'
import { preloadInOneFile } from '../../../electron.vite.config.js'

let folder: string
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), 'orivon-preload-'))
  writeFileSync(join(folder, 'entry.js'), "globalThis.ask = async () => (await import('./late.js')).late\n")
  writeFileSync(join(folder, 'late.js'), "export const late = 'loaded late'\n")
})
afterAll(() => { rmSync(folder, { recursive: true, force: true }) })

/** The files a preload's build writes, as electron-vite builds one entry. */
async function files (plugins: Plugin[]): Promise<string[]> {
  const built = await build({
    root: folder, configFile: false, logLevel: 'silent', plugins,
    build: { write: false, rollupOptions: { input: { entry: join(folder, 'entry.js') }, output: { format: 'cjs', entryFileNames: '[name].js' } } }
  })
  return [built].flat().flatMap((one) => 'output' in one ? one.output.map((file) => file.fileName) : [])
}

describe('preloadInOneFile', () => {
  it('keeps what the preload loads late in its own file, which is two without it', async () => {
    expect(await files([])).toHaveLength(2)
    expect(await files([preloadInOneFile()])).toEqual(['entry.js'])
  })
})
