// test:changed reads src/main/integrations/ src/main/shipped-bundle/ src/trust/
import { describe, expect, it } from 'vitest'
import type { Plugin } from 'vite'
import { WEB3_DECLARATION } from '../../../src/packages/web3/integration/declaration.js'
import { seeded } from '../../../src/integrations/tests/fixtures.js'
import type { NewBuiltIn } from '../../../src/integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../src/integrations/registry-model.js'
import { protocolsSource } from '../../../src/main/integrations/builtins/protocols.js'
import { identityOfEntry } from '../../../src/main/integrations/integration-verdicts.js'
import { integrationIdOf } from '../../../src/trust/integration-subject.js'
import type { EmbeddedBundle } from '../../../src/main/shipped-bundle/assemble.js'
import { SHIPPED_INTEGRATIONS_DIR, embedBundle, shippedRecord } from '../bundles/embed-bundle-plugin.js'

const HASH = 'c'.repeat(64)
const bundle = (bundleHash = `sha256:${HASH}`): EmbeddedBundle => ({ origin: 'https://web3.example', bundleHash, pin: {} as EmbeddedBundle['pin'], files: { '/index.html': '<p>x</p>' } })
const CARRYING = 'src/packages/web3/main/embedded.ts'

/** Drives the plugin's hooks the way the build does: the carrying file is transformed, then the output is generated. */
async function build (made: EmbeddedBundle): Promise<Map<string, string>> {
  const plugin = embedBundle('/root', { name: 'builtin-web3', placeholder: '__PLACEHOLDER__', file: CARRYING, sources: [], declarationId: 'web3', make: async () => made }) as Required<Pick<Plugin, 'buildStart' | 'transform' | 'generateBundle'>>
  const emitted = new Map<string, string>()
  const context = { addWatchFile: () => {}, emitFile: (file: { fileName: string, source: string }) => { emitted.set(file.fileName, file.source) } }
  await (plugin.buildStart as (this: unknown) => unknown).call(context)
  await (plugin.transform as (this: unknown, code: string, id: string) => unknown).call(context, 'const text = __PLACEHOLDER__', `/root/${CARRYING}`)
  await (plugin.generateBundle as (this: unknown, options: unknown, output: unknown) => unknown).call(context, {}, {})
  return emitted
}

describe('what the build leaves for a provider to read about a shipped integration', () => {
  it('is a record under shipped-integrations naming it by its bundle hash and declaration id', async () => {
    const emitted = await build(bundle())
    expect([...emitted.keys()]).toEqual([`${SHIPPED_INTEGRATIONS_DIR}/builtin-web3.json`])
    expect(JSON.parse(emitted.get(`${SHIPPED_INTEGRATIONS_DIR}/builtin-web3.json`) ?? '')).toEqual({
      name: 'builtin-web3', id: `integration:${HASH}#web3`, declarationId: 'web3', origin: 'https://web3.example', bundleHash: `sha256:${HASH}`
    })
  })

  it('is the identifier the browser asks the providers about when that integration serves a page', () => {
    const hash = `sha256:${HASH}`
    const [row] = protocolsSource() as [NewBuiltIn]
    const entry = seeded({ ...row, hosted: { ...(row.hosted as NonNullable<NewBuiltIn['hosted']>), bundleHash: hash } })[0] as IntegrationEntry
    const identity = identityOfEntry(entry, () => undefined)
    expect(identity === undefined ? undefined : integrationIdOf(identity)).toBe(shippedRecord('builtin-web3', WEB3_DECLARATION.id, bundle(hash)).id)
  })

  it('differs when the shipped files differ, so a release that changes them is judged again', () => {
    expect(shippedRecord('builtin-web3', 'web3', bundle(`sha256:${'d'.repeat(64)}`)).id).not.toBe(shippedRecord('builtin-web3', 'web3', bundle()).id)
  })

  it('fails the build for a hash that names no integration instead of leaving a record nobody can use', () => {
    expect(() => shippedRecord('builtin-web3', 'web3', bundle('not-a-hash'))).toThrow(/name no integration/)
  })
})
