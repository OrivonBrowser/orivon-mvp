import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { validateModule } from '../../../standards/validate-module.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

// A browser-only module that is `openToIntegrations`: an integration asks it as any code, a site is refused as before.
const NET = 'BTC_NET_0_1'
const SITE = 'https://site.example'
const INTEGRATION = integrationPrincipal('https://wallet.example', 'crypto') as string

const node: CodeProvider = { id: 'node', name: 'node', where: 'this computer', codes: [NET], async call () { return 5 } }

function closed (open: boolean): StandardModule {
  return { ...moduleJson(), browserOnly: true, ...(open ? { openToIntegrations: true } : {}) } as unknown as StandardModule
}

function routerOver (module: StandardModule) {
  const registry = createStandardRegistry([module])
  return createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === NET ? [node] : [], coreFor: () => [] }, now: Date.now })
}

const call = async (open: boolean, caller: string): Promise<unknown> =>
  await routerOver(closed(open)).call({ caller, code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000 } as never, new AbortController().signal).catch((error: { code?: string }) => error.code)

describe('a browser-only code that integrations may use', () => {
  it('is answered to an integration, and refused to a site', async () => {
    expect(await call(true, INTEGRATION)).toBe(5)
    expect(await call(true, SITE)).toBe('denied')
    expect(await call(false, INTEGRATION)).toBe('denied')
  })

  it('is told as provided to an integration alone', () => {
    const router = routerOver(closed(true))
    expect([router.hasProvider(NET, INTEGRATION), router.hasProvider(NET, SITE)]).toEqual([true, false])
    expect(routerOver(closed(false)).hasProvider(NET, INTEGRATION)).toBe(false)
  })

  it('is only said by a module that is closed to someone', () => {
    expect(validateModule({ ...moduleJson(), openToIntegrations: true }).ok).toBe(false)
  })
})
