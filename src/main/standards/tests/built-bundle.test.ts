import { isBuiltin } from 'node:module'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build } from 'vite'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { RECORD_TYPES } from '../../../standards/record-types/index.js'

// test:changed reads src/main/standards/live-registry.ts

// The official modules are JSON files; the main process loads them as imports, so the bundler has to
// carry them into the one file it writes. The same bundler builds the main process (electron.vite.config.ts).
async function bundleOf (entry: string): Promise<string> {
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      ssr: entry,
      rollupOptions: { external: (id: string) => id === 'electron' || isBuiltin(id) }
    }
  })
  const bundles = Array.isArray(output) ? output : [output]
  return bundles.flatMap((bundle) => 'output' in bundle ? bundle.output : []).map((file) => file.type === 'chunk' ? file.code : '').join('\n')
}

describe('the live registry as the main process bundles it', () => {
  it('carries every official module and record type inside the bundle, with no file left to read', { timeout: 120_000 }, async () => {
    const code = await bundleOf(join(import.meta.dirname, '../live-registry.ts'))
    for (const module of OFFICIAL_MODULES) {
      expect(code, module.code).toContain(module.description)
      expect(code, module.code).toContain(module.waitWords)
    }
    expect(code).toContain('orivon-standard/1')
    expect(code).not.toMatch(/\.json['"]/)
    expect(code).not.toMatch(/readFileSync|createRequire/)
  })

  it('carries the record types when something in the main process imports them', { timeout: 120_000 }, async () => {
    const code = await bundleOf(join(import.meta.dirname, '../../../standards/record-types/index.ts'))
    for (const definition of RECORD_TYPES) {
      for (const form of definition.identifierForms) expect(code, definition.recordType).toContain(form.pattern)
    }
    expect(code).not.toMatch(/\.json['"]/)
  })
})
