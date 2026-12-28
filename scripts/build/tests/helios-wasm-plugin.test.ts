// Helios's glue keeps the module it was given in a variable of its own, so a page script that holds two copies of it gives one the WebAssembly and runs the other.
// A checkout whose `node_modules` is a link (a worktree) is where two can come from: the plugin names the package by one path and the bundler by another.
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { expect, it } from 'vitest'
import { GLUE_FALLBACK, HELIOS_GLUE, heliosWasmFile } from '../bundles/helios-wasm-plugin.js'

const MODULES = resolve(import.meta.dirname, '../../../node_modules')

it('a page script holds one copy of the glue, with node_modules a link too', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orivon-helios-link-'))
  try {
    symlinkSync(MODULES, join(root, 'node_modules'), 'junction')
    writeFileSync(join(root, 'entry.js'), `import { initSync } from '${HELIOS_GLUE}'\nimport { createHeliosProvider } from '@a16z/helios'\nself.made = [initSync, createHeliosProvider]\n`)
    const glue = new Set<string>()
    await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [heliosWasmFile(root), { name: 'glue-ids', moduleParsed: ({ id }) => { if (/@a16z\/helios\/pkg\/index\.js$/u.test(id.replaceAll('\\', '/'))) glue.add(id) } }],
      build: { write: false, minify: false, lib: { entry: join(root, 'entry.js'), formats: ['iife'], name: 'made', fileName: () => 'page.js' } }
    })
    expect([...glue]).toHaveLength(1)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}, 60_000)

it('a build that would hold two copies of the glue fails', () => {
  const { transform, buildStart } = heliosWasmFile(resolve(MODULES, '..')) as unknown as { transform: (code: string, id: string) => unknown, buildStart: () => void }
  const id = '/a/node_modules/@a16z/helios/pkg/index.js'
  expect(transform(GLUE_FALLBACK, id)).toMatchObject({ code: expect.stringContaining('was not given its WebAssembly') as string })
  expect(transform(GLUE_FALLBACK, id)).not.toBeNull()
  expect(() => transform(GLUE_FALLBACK, `/b${id}`)).toThrow('a page script holds one glue of Helios')
  buildStart()
  expect(transform(GLUE_FALLBACK, `/b${id}`)).not.toBeNull()
})
