import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { PreviewAsk } from '../../preview/preview-ports.js'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'
import { createIpfsPreviewProvider } from '../builtin-providers/ipfs-preview.js'
import { createCallTracker } from '../call-tracker.js'
import { createStandardRouter, type CodeProvider, type ProviderTable } from '../standard-router.js'

const CODE = 'IPFS_0_2'
const SITE = 'https://site.example'
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const never = new AbortController().signal

const ipfs = OFFICIAL_MODULES.find((module) => module.code === CODE) as StandardModule

/** An installed provider (an integration, as the router sees one) that declares IPFS_0_2 and answers every function it is asked. */
function integration () {
  const asked: string[] = []
  const provider: CodeProvider = {
    id: 'an-integration',
    name: 'An integration',
    where: 'elsewhere',
    codes: [CODE],
    async call (_code, fn) {
      asked.push(fn)
      return fn === 'previewOpen' ? true : new Uint8Array([1])
    }
  }
  return { provider, asked }
}

function setup (providers: { ordinary: CodeProvider[], core: CodeProvider[] }) {
  const table: ProviderTable = { providersFor: () => providers.ordinary, coreFor: () => providers.core }
  const now = Date.now
  return createStandardRouter({ registry: createStandardRegistry([ipfs]).asView(), providers: table, now, tracker: createCallTracker({ now }) })
}

const useCall = (fn: string, args: readonly unknown[]) => ({ ...topLevel(SITE, Date.now(), 10_000), code: CODE, fn, args })

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('IPFS_0_2 preview group', () => {
  it('is answered by the browser: it is a group of its own that only core providers answer, and the read and store groups are not', () => {
    const registry = createStandardRegistry([ipfs]).asView()
    expect(registry.isCoreAnswered(CODE, 'preview')).toBe(true)
    expect(registry.isCoreAnswered(CODE, 'read')).toBe(false)
    expect(registry.isCoreAnswered(CODE, 'store')).toBe(false)
    expect(ipfs.functions['previewOpen']?.group).toBe('preview')
  })

  it('never asks an installed provider that declares IPFS_0_2 for previewOpen, and asks the browser\'s own', async () => {
    const other = integration()
    const asked: PreviewAsk[] = []
    const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE, sender: 4 }), routedApp: () => false, previews: async (ask) => { asked.push(ask); return { ok: true } } }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    await expect(router.call(useCall('previewOpen', [ROOT]), never)).resolves.toBe(true)
    expect(asked).toHaveLength(1)
    expect(other.asked).toEqual([])
    // The groups an integration may answer are still its own.
    await router.call(useCall('get', [ROOT]), never)
    expect(other.asked).toEqual(['get'])
  })

  it('is unavailable when only an installed provider offers IPFS_0_2, which is never asked', async () => {
    const other = integration()
    const router = setup({ ordinary: [other.provider], core: [] })
    expect(await failure(router.call(useCall('previewOpen', [ROOT]), never))).toBe('unavailable')
    expect(other.asked).toEqual([])
  })

  it('is unavailable from the browser\'s own provider where no preview can be shown, and an installed provider is still not asked', async () => {
    const other = integration()
    const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE }), routedApp: () => false }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    expect(await failure(router.call(useCall('previewOpen', [ROOT]), never))).toBe('unavailable')
    expect(other.asked).toEqual([])
  })
})
