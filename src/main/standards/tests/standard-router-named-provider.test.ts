import { describe, expect, it } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { keyedModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter, type CodeProvider, type ProviderTable } from '../standard-router.js'

const NAMES = 'NAMES_0_1'
const BROWSER = 'internal:browser'

/** A provider that answers every call with `id`, and counts the calls it was asked. */
function provider (id: string, keys: string[]): CodeProvider & { calls: number } {
  const made = { id, name: id, where: 'this computer', codes: [NAMES], keys, calls: 0, async call () { made.calls += 1; return id } }
  return made
}

/** The official names module: routed by its name argument. */
function byName (): StandardModule {
  const keyed = keyedModuleJson()
  keyed.keyedBy = { arg: 'name', kind: 'namespace' }
  keyed.functions.resolve.args = [{ name: 'name', type: { kind: 'string', maxLength: 253 } }]
  return keyed as StandardModule
}

describe('a call that names its provider, in a test build with a stand-in in the row\'s place', () => {
  it('asks the row it names, though the stand-in takes its turn in a walk, and walks to the stand-in otherwise', async () => {
    const row = provider('row', ['.fixturens', '.eth'])
    const standIn = provider('stand-in', ['.eth'])
    const providers: ProviderTable = { providersFor: () => [row], coreFor: () => [], walkFor: () => [standIn] }
    const now = Date.now
    const router = createStandardRouter({ registry: createStandardRegistry([moduleJson() as StandardModule, byName()]).asView(), providers, now, tracker: createCallTracker({ now }) })
    expect(await router.callInternal(BROWSER, NAMES, 'resolve', ['site.fixturens'], { provider: 'row' })).toBe('row')
    expect(await router.callInternal(BROWSER, NAMES, 'resolve', ['a.eth'], { provider: 'stand-in' })).toBe('stand-in')
    expect(await router.callInternal(BROWSER, NAMES, 'resolve', ['a.eth'], {})).toBe('stand-in')
    expect([row.calls, standIn.calls]).toEqual([1, 2])
  })
})
