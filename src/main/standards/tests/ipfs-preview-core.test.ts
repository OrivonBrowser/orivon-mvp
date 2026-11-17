import { CID } from 'multiformats/cid'
import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { carOf } from '../../../protocols/ipfs/car-write.js'
import type { InspectAsk, InspectFolderAsk, PreviewAsk } from '../../preview/preview-ports.js'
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

describe('IPFS_0_2 inspect group', () => {
  const result = { status: 'loaded', title: 'T', errors: [], console: [], loads: [], omitted: 0, text: 'hi', textCut: false } as const

  it('is answered by the browser, in a group of its own that is neither the preview\'s nor an installed provider\'s', () => {
    const registry = createStandardRegistry([ipfs]).asView()
    expect(registry.isCoreAnswered(CODE, 'inspect')).toBe(true)
    expect(ipfs.functions['previewInspect']?.group).toBe('inspect')
    expect(ipfs.functions['previewInspectFolder']?.group).toBe('inspect')
    expect(registry.functionsFor(CODE, ['inspect'])).toEqual(['previewInspect', 'previewInspectFolder'])
  })

  it('never asks an installed provider that declares IPFS_0_2 for previewInspect, and asks the browser\'s own with the call\'s options as a plan', async () => {
    const other = integration()
    const asked: InspectAsk[] = []
    const env: BuiltinEnvironment = {
      now: Date.now, partiesOf: () => ({ caller: SITE, sender: 4 }), routedApp: () => false,
      inspections: async (ask) => { asked.push(ask); return { ok: true, result } }
    }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    await expect(router.call(useCall('previewInspect', [ROOT, { width: 640 }]), never)).resolves.toEqual(result)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.plan).toMatchObject({ width: 640, height: 800 })
    expect(other.asked).toEqual([])
  })

  it('refuses an option out of its bounds before any provider is asked', async () => {
    const other = integration()
    const asked: InspectAsk[] = []
    const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE, sender: 4 }), routedApp: () => false, inspections: async (ask) => { asked.push(ask); return { ok: true, result } } }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    for (const options of [{ width: 100 }, { height: 5000 }, { settleMs: 6000 }, { unknown: 1 }, { path: '../x' }, 'wide', null]) {
      expect(await failure(router.call(useCall('previewInspect', [ROOT, options]), never)), JSON.stringify(options)).toBe('invalid')
    }
    expect(asked).toEqual([])
    expect(other.asked).toEqual([])
  })

  it('is unavailable where nothing can run a folder, and an installed provider is still not asked', async () => {
    const other = integration()
    const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE }), routedApp: () => false }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    expect(await failure(router.call(useCall('previewInspect', [ROOT]), never))).toBe('unavailable')
    expect(other.asked).toEqual([])
  })
})

describe('IPFS_0_2 inspecting a folder handed in', () => {
  const result = { status: 'loaded', title: 'T', errors: [], console: [], loads: [], omitted: 0, text: 'hi', textCut: false } as const
  const car = carOf([CID.parse(ROOT)], [])

  it('is a call that needs no confirmation and keeps nothing: the function is of a group that only reads', () => {
    const registry = createStandardRegistry([ipfs]).asView()
    expect(registry.needsConfirmation(CODE, 'previewInspectFolder')).toBe(false)
    expect(registry.riskOf(CODE, 'inspect')).toBe(2)
    expect(ipfs.functions['previewInspectFolder']?.effect).toBe('local')
  })

  it('never asks an installed provider that declares IPFS_0_2 for it, and asks the browser\'s own with the CAR and the call\'s options as a plan', async () => {
    const other = integration()
    const asked: InspectFolderAsk[] = []
    const env: BuiltinEnvironment = {
      now: Date.now, partiesOf: () => ({ caller: SITE, sender: 4 }), routedApp: () => false,
      folderInspections: async (ask) => { asked.push(ask); return { ok: true, result } }
    }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    await expect(router.call(useCall('previewInspectFolder', [car, { height: 400 }]), never)).resolves.toEqual(result)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.plan).toMatchObject({ width: 1280, height: 400 })
    expect(asked[0]?.car).toEqual(car)
    expect(other.asked).toEqual([])
  })

  it('refuses a CAR past what one chunk of an import holds, a CAR that is not bytes and an option out of its bounds before any provider is asked', async () => {
    const other = integration()
    const asked: InspectFolderAsk[] = []
    const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE, sender: 4 }), routedApp: () => false, folderInspections: async (ask) => { asked.push(ask); return { ok: true, result } } }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    expect(await failure(router.call(useCall('previewInspectFolder', [new Uint8Array(983_041)]), never))).toBe('invalid')
    expect(await failure(router.call(useCall('previewInspectFolder', [ROOT]), never))).toBe('invalid')
    expect(await failure(router.call(useCall('previewInspectFolder', []), never))).toBe('invalid')
    expect(await failure(router.call(useCall('previewInspectFolder', [car, { width: 100 }]), never))).toBe('invalid')
    expect(asked).toEqual([])
    expect(other.asked).toEqual([])
  })

  it('is unavailable where nothing can run a folder, and an installed provider is still not asked', async () => {
    const other = integration()
    const env: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: SITE }), routedApp: () => false }
    const router = setup({ ordinary: [other.provider], core: [createIpfsPreviewProvider(env)] })
    expect(await failure(router.call(useCall('previewInspectFolder', [car]), never))).toBe('unavailable')
    expect(other.asked).toEqual([])
  })
})
