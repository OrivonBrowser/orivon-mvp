import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { esbuildWasmPacked } from '../../../../../../scripts/build/bundles/agent-build-data.js'
import { ESBUILD_LIBRARY, loadEsbuildModule } from '../esbuild-module.js'
import { sha256Hex } from '../verify.js'

const ROOT = fileURLToPath(new URL('../../../../../../', import.meta.url))
const wasm = readFileSync(`${ROOT}node_modules/esbuild-wasm/esbuild.wasm`)
const packed = (bytes: Uint8Array): string => gzipSync(bytes).toString('base64')

describe('the bundler\'s module', () => {
  it('is the file of the installed package that the pin names, at the version it names', async () => {
    expect(await sha256Hex(wasm)).toBe(ESBUILD_LIBRARY.sha256)
    const installed = JSON.parse(readFileSync(`${ROOT}node_modules/esbuild-wasm/package.json`, 'utf8')) as { version: string }
    expect(installed.version).toBe(ESBUILD_LIBRARY.version)
    expect(ESBUILD_LIBRARY.id).toBe('lib.esbuild')
  })

  it('loads from the packed copy the worker carries, compiled', async () => {
    const loaded = await loadEsbuildModule(esbuildWasmPacked(ROOT))
    expect(loaded.ok).toBe(true)
    if (loaded.ok) expect(loaded.module).toBeInstanceOf(WebAssembly.Module)
  })
})

describe('a module that is not the pinned one is never run', () => {
  const refusedWith = async (text: string, expected?: string): Promise<string> => {
    const loaded = await loadEsbuildModule(text, expected)
    expect(loaded.ok).toBe(false)
    return loaded.ok ? '' : loaded.words
  }

  it('refuses one byte changed, even when the gzip around it is sound', async () => {
    const changed = Uint8Array.from(wasm)
    changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1
    const words = await refusedWith(packed(changed))
    expect(words).toContain('not the one that was pinned')
    expect(words).toContain('Nothing was built.')
  })

  it('refuses a sound module of another program', async () => {
    const empty = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])
    expect(await refusedWith(packed(empty))).toContain('not the one that was pinned')
  })

  it('refuses text that is not gzip, and text that is not base64', async () => {
    expect(await refusedWith(Buffer.from('plain text, not gzip').toString('base64'))).toContain('could not be unpacked')
    expect(await refusedWith('%%% not base64 %%%')).toContain('could not be unpacked')
    expect(await refusedWith('')).toContain('could not be unpacked')
  })

  it('refuses bytes that hash as pinned but are not a module', async () => {
    const text = new TextEncoder().encode('these bytes are not a module')
    expect(await refusedWith(packed(text), await sha256Hex(text))).toContain('could not be compiled')
  })
})
