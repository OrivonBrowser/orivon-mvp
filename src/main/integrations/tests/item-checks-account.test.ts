import { afterEach, describe, expect, it } from 'vitest'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { ConformanceDeps } from '../conformance-at-install.js'
import { testAccount } from '../../../../test/apps/integrations/test-account/site.mjs'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { createInstallRunner } from '../install-runner.js'
import { checkItem } from '../item-checks.js'
import type { NodeHosting, StartedNode } from '../node-hosting.js'
import { ORIGIN, TRADE, createRig, standardDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'

const account: AccountIntegration = {
  type: 'account',
  id: 'keys',
  name: 'Keys',
  entry: 'account.html',
  descriptors: [{ id: 'main', title: 'Main', algorithm: { curve: 'secp256k1', scheme: 'schnorr' }, key: { held: 'here' } }] as never
}

const registry = createStandardRegistry(OFFICIAL_MODULES as readonly StandardModule[])

function depsOver (over: Partial<ConformanceDeps>): Parameters<typeof checkItem>[1] {
  const conformance: ConformanceDeps = { files: { origin: 'https://keys.example', read: async () => undefined }, registry, ...over }
  return { provider: { fetchJson: async () => ({ kind: 'missing' }) as never, isDevEthName: () => false }, conformance }
}

describe('checkItem for an Account', () => {
  it('tests an Account through a host of its own and is not refused for lack of an invoker', async () => {
    const started: string[] = []
    const startNode = async (declaration: { id: string }): Promise<never> => {
      started.push(declaration.id)
      return { ok: true, invokeFor: () => async () => { throw Object.assign(new Error('x'), { code: 'invalid' }) }, end: async () => undefined } as never
    }
    const checked = await checkItem(account, depsOver({ startNode }))
    expect(started).toEqual(['keys'])
    expect(checked).not.toMatchObject({ ok: false, refusal: { code: 'not-runnable' } })
  })

  it('is refused as not tested, never as not runnable, when the build has no way to start its host', async () => {
    const checked = await checkItem(account, depsOver({}))
    expect(checked.ok).toBe(false)
    if (!checked.ok) expect(checked.refusal.code).not.toBe('not-runnable')
  })
})

describe('the transport of an Account in an install', () => {
  const rigs: Rig[] = []
  afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

  const start = (made: Rig): NodeHosting => ({
    start: async (request): Promise<StartedNode> => {
      void request
      void made
      return { ok: true, invokeFor: () => async () => { throw Object.assign(new Error('x'), { code: 'invalid' }) }, end: async () => undefined }
    }
  })

  it('refuses an Account whose transport is a module of the same site that is not a network code', async () => {
    const module = moduleJson()
    module.code = TRADE
    module.kind = 'data-gathering'
    const file = JSON.stringify(module)
    const keys = { ...testAccount({ panel: null, keyHeld: 'elsewhere', transport: TRADE, uses: [{ code: TRADE, why: 'reach its keys' }] }), entry: 'account.html' } as unknown as Integration
    const made = createRig({ site: { integrations: [standardDeclaration(file), keys], files: { 'trade.json': file, 'account.html': '<!doctype html><title>a</title>' } } })
    rigs.push(made)
    const result = await createInstallRunner({ ...made.deps, nodes: start(made) }).install({ hintedUrl: ORIGIN })
    expect(result).toMatchObject({ outcome: 'refused', refusals: [{ code: 'account-transport' }] })
  })
})
