import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILD_DATA_MODULE, BUNDLER_SOURCE, REACHES, buildDataPlugin, curatedTexts, cutBundlerSource, esbuildWasmPacked } from '../bundles/agent-build-data.js'

const noted = vi.hoisted(() => [] as string[])
vi.mock('../bundles/licence-notices-plugin.js', () => ({ noteEmbeddedPackage: (dir: string) => { noted.push(dir) } }))

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const bundler = readFileSync(join(ROOT, 'node_modules', BUNDLER_SOURCE), 'utf8')

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

const rootWith = (files: Record<string, string>): string => {
  const root = mkdtempSync(join(tmpdir(), 'orivon-build-data-'))
  roots.push(root)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return root
}

describe('the bundler\'s source as the build worker carries it', () => {
  it('names none of the ways a script reaches the network or starts another worker', () => {
    const cut = cutBundlerSource(bundler)
    for (const reach of REACHES) expect(cut.includes(reach), reach).toBe(false)
    expect(cut.length).toBeLessThan(bundler.length)
  })

  it('still holds the bundler\'s own API', () => {
    const cut = cutBundlerSource(bundler)
    for (const name of ['initialize', 'build', 'transform']) expect(cut).toContain(name)
  })

  it('stops when the bundler is a version whose spans moved, instead of shipping it uncut', () => {
    expect(() => cutBundlerSource(bundler.replace('if (useWorker) {', 'if (useWorkerNow) {'))).toThrow(/exactly one span/)
    expect(() => cutBundlerSource(bundler.replaceAll('const res = await fetch(wasm);', 'const res = await load(wasm);'))).toThrow(/exactly one span/)
    expect(() => cutBundlerSource('export const nothing = 1')).toThrow(/exactly one span/)
  })

  it('stops when the bundler grows a new way to reach out that no cut covers', () => {
    expect(() => cutBundlerSource(`${bundler}\nexport const reach = () => new WebSocket("wss://example.invalid")\n`)).toThrow(/still names WebSocket/)
  })
})

describe('the data the worker is built with', () => {
  it('names each package it embeds as text to the licence notices, which see no module of it', () => {
    const load = buildDataPlugin(ROOT).load as (id: string) => string
    load(`\0${BUILD_DATA_MODULE}`)
    expect(noted).toContain(join(ROOT, 'node_modules', 'preact'))
  })

  it('packs the module of the installed package, after its bytes are shown to be the pinned ones', () => {
    expect(esbuildWasmPacked(ROOT).length).toBeGreaterThan(1000)
  })

  it('refuses a module that is not the pinned one, naming the file', () => {
    const root = rootWith({ 'node_modules/esbuild-wasm/esbuild.wasm': 'not the module' })
    expect(() => esbuildWasmPacked(root)).toThrow(/esbuild\.wasm is not the module lib\.esbuild@/)
  })

  it('refuses a file of the set that is not the pinned one, naming the specifier', () => {
    const root = rootWith({ 'node_modules/preact/dist/preact.module.js': 'export {}' })
    expect(() => curatedTexts(root)).toThrow(/preact\.module\.js is not the file preact pins/)
  })

  it('reads every file of the set from the installed packages', () => {
    expect(Object.keys(curatedTexts(ROOT))).toEqual(['preact', 'preact/hooks'])
  })
})
