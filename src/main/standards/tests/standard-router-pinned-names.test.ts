// A call the verifier makes to an installed resolver of `.eth` names is pinned to that resolver: the walk of the router's order for the key
// would start at the built-in names provider, which asks the verifier, which asks the resolver again. The row of `*` is reached the same way and no other.

import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { keyedModuleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderTable } from '../standard-router.js'

const NAMES = 'NAMES_0_1'

function namesModule (): StandardModule {
  const keyed = keyedModuleJson()
  keyed.keyedBy = { arg: 'name', kind: 'namespace' }
  keyed.functions.resolve.args = [{ name: 'name', type: { kind: 'string', maxLength: 253 } }]
  return keyed as StandardModule
}

describe('a pinned call for a .eth name', () => {
  it('never reaches the built-in names provider when the installed resolver fails', async () => {
    let builtInCalls = 0
    const builtIn: CodeProvider = { id: 'internal:ens', name: 'ENS', where: 'this computer', codes: [NAMES], keys: ['.eth'], call: async () => { builtInCalls++; return 1 } }
    const installed: CodeProvider = { id: 'integration:https://other.example#names', name: 'Other', where: 'this computer', codes: [NAMES], keys: ['.eth'], call: async () => { throw fail('unavailable', 'down') } }
    const providers: ProviderTable = { providersFor: () => [builtIn, installed], coreFor: () => [] }
    const router = createStandardRouter({ registry: createStandardRegistry([namesModule()]).asView(), providers, now: Date.now })
    await expect(router.callInternal('internal:verifier', NAMES, 'resolve', ['bisq.eth'], { onBehalfOf: 'load of bisq.eth', provider: installed.id })).rejects.toMatchObject({ code: 'unavailable' })
    expect(builtInCalls).toBe(0)
  })
})

describe('a call for the row of `*`', () => {
  const catchAll: CodeProvider = { id: 'integration:https://all.example#names', name: 'Every name', where: 'this computer', codes: [NAMES], keys: ['*'], call: async () => 'all' }
  const sol: CodeProvider = { id: 'integration:https://sol.example#names', name: 'Sol', where: 'this computer', codes: [NAMES], keys: ['.sol'], call: async () => 'sol' }
  const router = createStandardRouter({ registry: createStandardRegistry([namesModule()]).asView(), providers: { providersFor: () => [sol, catchAll], coreFor: () => [] }, now: Date.now })

  it('reaches it for a name of any top-level domain when the call names it', async () => {
    await expect(router.callInternal('internal:verifier', NAMES, 'resolve', ['bob.zed'], { onBehalfOf: 'load of bob.zed', provider: catchAll.id })).resolves.toBe('all')
  })

  it('never reaches it from a call that does not name it, so a name of another group is not asked of it', async () => {
    await expect(router.callInternal('internal:verifier', NAMES, 'resolve', ['bob.zed'], { onBehalfOf: 'load of bob.zed' })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(router.callInternal('internal:verifier', NAMES, 'resolve', ['bob.sol'], { onBehalfOf: 'load of bob.sol' })).resolves.toBe('sol')
  })
})

describe('the row of `*` in a standard keyed by something other than a namespace', () => {
  it('is no match for a call that names it: `*` stands for every namespace and for no record type', async () => {
    const keyed = keyedModuleJson()
    keyed.keyedBy = { arg: 'name', kind: 'record-type' }
    keyed.functions.resolve.args = [{ name: 'name', type: { kind: 'string', maxLength: 253 } }]
    const catchAll: CodeProvider = { id: 'integration:https://all.example#names', name: 'Every name', where: 'this computer', codes: [NAMES], keys: ['*'], call: async () => 'all' }
    const router = createStandardRouter({ registry: createStandardRegistry([keyed as StandardModule]).asView(), providers: { providersFor: () => [catchAll], coreFor: () => [] }, now: Date.now })
    await expect(router.callInternal('internal:verifier', NAMES, 'resolve', ['bob.zed'], { onBehalfOf: 'load of bob.zed', provider: catchAll.id })).rejects.toMatchObject({ code: 'unavailable' })
  })
})
