// test:changed reads src/main/integrations/ src/main/shipped-bundle/ src/trust/
import { describe, expect, it } from 'vitest'
import type { Plugin } from 'vite'
import { WEB3_DECLARATION } from '../../../src/packages/web3/integration/declaration.js'
import { seeded } from '../../../src/integrations/tests/fixtures.js'
import type { NewBuiltIn } from '../../../src/integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../src/integrations/registry-model.js'
import { declarationHashOf } from '../../../src/loader/manifest/integrations.js'
import { identityOfEntry } from '../../../src/main/integrations/integration-verdicts.js'
import { integrationIdOf } from '../../../src/trust/integration-subject.js'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'
import { EMBEDDED_DIR, storedPayload } from '../../../src/main/shipped-bundle/stored-payload.js'
import { INLINE_LIMIT, SHIPPED_INTEGRATIONS_DIR, embedBundle, embedPayload, shippedRecord } from '../bundles/embed-bundle-plugin.js'

const HASH = 'c'.repeat(64)
const bundle = (bundleHash = `sha256:${HASH}`): EmbeddedBundle => ({ origin: 'https://web3.example', bundleHash, pin: {} as EmbeddedBundle['pin'], files: { '/index.html': '<p>x</p>' } })
const CARRYING = 'src/main/builtin-agent/embedded.ts'

const SOURCE = 'const text = __PLACEHOLDER__; const hash = __HASH__'

/** Drives the plugin's hooks the way the build does: the carrying file is transformed, then the output is generated. */
async function buildCode (made: EmbeddedBundle, source = SOURCE): Promise<{ code: string, emitted: Map<string, string> }> {
  const plugin = embedBundle('/root', { name: 'builtin-sample', placeholder: '__PLACEHOLDER__', hashPlaceholder: '__HASH__', file: CARRYING, sources: [], declarationId: 'web3', make: async () => made }) as Required<Pick<Plugin, 'buildStart' | 'transform' | 'generateBundle'>>
  const emitted = new Map<string, string>()
  const context = { addWatchFile: () => {}, emitFile: (file: { fileName: string, source: string }) => { emitted.set(file.fileName, file.source) } }
  await (plugin.buildStart as (this: unknown) => unknown).call(context)
  const out = await (plugin.transform as (this: unknown, code: string, id: string) => Promise<{ code: string }>).call(context, source, `/root/${CARRYING}`)
  await (plugin.generateBundle as (this: unknown, options: unknown, output: unknown) => unknown).call(context, {}, {})
  return { code: out.code, emitted }
}

const build = async (made: EmbeddedBundle): Promise<Map<string, string>> => (await buildCode(made)).emitted

describe('what the build leaves for a provider to read about a shipped integration', () => {
  it('is a record under shipped-integrations naming it by its bundle hash and declaration id', async () => {
    const emitted = await build(bundle())
    expect([...emitted.keys()]).toEqual([`${SHIPPED_INTEGRATIONS_DIR}/builtin-sample.json`])
    expect(JSON.parse(emitted.get(`${SHIPPED_INTEGRATIONS_DIR}/builtin-sample.json`) ?? '')).toEqual({
      name: 'builtin-sample', id: `integration:${HASH}#web3`, declarationId: 'web3', origin: 'https://web3.example', bundleHash: `sha256:${HASH}`
    })
  })

  it('is the identifier the browser asks the providers about when that integration serves a page', () => {
    const hash = `sha256:${HASH}`
    const row: NewBuiltIn = {
      builtIn: true,
      id: 'builtin:sample-protocol',
      type: 'protocol',
      key: 'web3',
      name: 'Sample protocol',
      hosted: { origin: 'https://sample.orivon.invalid', declaration: WEB3_DECLARATION, declarationHash: declarationHashOf(WEB3_DECLARATION), bundleHash: hash },
      installedAt: 0
    }
    const entry = seeded(row)[0] as IntegrationEntry
    const identity = identityOfEntry(entry, () => undefined)
    expect(identity === undefined ? undefined : integrationIdOf(identity)).toBe(shippedRecord('builtin-sample', WEB3_DECLARATION.id, bundle(hash)).id)
  })

  it('differs when the shipped files differ, so a release that changes them is judged again', () => {
    expect(shippedRecord('builtin-sample', 'web3', bundle(`sha256:${'d'.repeat(64)}`)).id).not.toBe(shippedRecord('builtin-sample', 'web3', bundle()).id)
  })

  it('fails the build for a hash that names no integration instead of leaving a record nobody can use', () => {
    expect(() => shippedRecord('builtin-sample', 'web3', bundle('not-a-hash'))).toThrow(/name no integration/)
  })
})

describe('where the build puts a payload', () => {
  const small = bundle()
  const large: EmbeddedBundle = { ...small, files: { '/index.html': 'x'.repeat(INLINE_LIMIT) } }

  it('is the code, with the hash carried apart, for a payload no longer than the limit, and no file of it is written', async () => {
    const { code, emitted } = await buildCode(small)
    expect(code).toBe(`const text = ${JSON.stringify(JSON.stringify(small))}; const hash = ${JSON.stringify(small.bundleHash)}`)
    expect([...emitted.keys()]).toEqual([`${SHIPPED_INTEGRATIONS_DIR}/builtin-sample.json`])
  })

  it('is a file beside the build for a longer one: the code holds its path, its digest and the bundle\'s hash, and nothing of the payload', async () => {
    const { code, emitted } = await buildCode(large)
    const json = JSON.stringify(large)
    expect(emitted.get(`${EMBEDDED_DIR}/builtin-sample.json`)).toBe(json)
    expect(code).toBe(`const text = ${JSON.stringify(storedPayload(`${EMBEDDED_DIR}/builtin-sample.json`, json))}; const hash = ${JSON.stringify(large.bundleHash)}`)
    expect(code.length).toBeLessThan(512)
    expect(code).not.toContain('xxxx')
  })

  it('fails the build for a carrying file that does not name the hash exactly once', async () => {
    await expect(buildCode(small, 'const text = __PLACEHOLDER__')).rejects.toThrow(/__HASH__ exactly once/)
  })
})

describe('what the build carries of a payload, and what it checks after writing', () => {
  interface Made { readonly names: readonly string[], readonly files: Readonly<Record<string, Uint8Array>> }
  const made: Made = { names: ['a', 'b'], files: { 'packets/a/index.html': new Uint8Array([1, 2, 3]) } }
  type Hooks = Required<Pick<Plugin, 'buildStart' | 'transform' | 'generateBundle' | 'writeBundle'>>

  const plugin = (written?: (outDir: string, payload: Made) => void | Promise<void>): Hooks => embedPayload<Made>('/root', {
    name: 'packets',
    placeholder: '__PLACEHOLDER__',
    file: CARRYING,
    sources: [],
    make: async () => made,
    carried: (payload) => payload.names,
    emit: (payload) => Object.entries(payload.files).map(([fileName, source]) => ({ fileName, source })),
    ...(written === undefined ? {} : { written })
  }) as Hooks

  async function run (hooks: Hooks, options: { dir?: string } = { dir: '/root/out' }): Promise<{ code: string, emitted: Map<string, string | Uint8Array> }> {
    const emitted = new Map<string, string | Uint8Array>()
    const context = { addWatchFile: () => {}, emitFile: (file: { fileName: string, source: string | Uint8Array }) => { emitted.set(file.fileName, file.source) } }
    await (hooks.buildStart as (this: unknown) => unknown).call(context)
    const out = await (hooks.transform as (this: unknown, code: string, id: string) => Promise<{ code: string }>).call(context, 'const text = __PLACEHOLDER__', `/root/${CARRYING}`)
    await (hooks.generateBundle as (this: unknown, options: unknown, output: unknown) => unknown).call(context, {}, {})
    await (hooks.writeBundle as (this: unknown, options: unknown) => unknown).call(context, options)
    return { code: out.code, emitted }
  }

  it('embeds what `carried` says and writes every file `emit` lists, bytes as they are', async () => {
    const { code, emitted } = await run(plugin())
    expect(code).toBe(`const text = ${JSON.stringify(JSON.stringify(made.names))}`)
    expect([...emitted.keys()]).toEqual(['packets/a/index.html'])
    expect(emitted.get('packets/a/index.html')).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('hands the output folder and the payload to the check once the bundle is written, and fails the build when it throws', async () => {
    const seen: unknown[] = []
    await run(plugin((dir, payload) => { seen.push(dir, payload) }))
    expect(seen).toEqual(['/root/out', made])
    await expect(run(plugin(() => { throw new Error('a file did not land as made') }))).rejects.toThrow('a file did not land as made')
  })

  it('fails the build when a check is asked for and the build wrote no output folder', async () => {
    await expect(run(plugin(() => {}), {})).rejects.toThrow(/wrote no output folder/)
  })
})
