import { describe, expect, it, vi } from 'vitest'
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import { retireAppOrigin } from '../../electron/app-partitions.js'
import type { Session } from 'electron'
import { manifestJson, memoryStorage, utf8 } from '../../tests/test-helpers.js'
import { createLiveRequestHandler } from '../live-serve.js'
import { createAppRequestHandler } from '../serve.js'
import type { AppRequestHandler } from '../serve.js'
import { parseManifest } from '../../manifest/manifest.js'

// Every answer at an app's origin, a refusal included, is bound by a policy that loads and runs nothing.

const ORIGIN = 'https://refused.example'
const UNDECLARED = `${ORIGIN}/none.txt`

function expectBound (response: Response, policy = "default-src 'none'; sandbox"): void {
  expect(response.headers.get('content-security-policy')).toBe(policy)
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
}

async function installed (): Promise<ReturnType<typeof memoryStorage>> {
  const storage = memoryStorage()
  const entries = [{ path: '/.well-known/orivon.json', content: utf8(manifestJson()) }, { path: '/index.html', content: utf8('<p>hi</p>') }]
  const tree = await bundleTree(entries)
  for (const entry of entries) await storage.writeAsset(ORIGIN, entry.path, entry.content)
  await storage.writePin(ORIGIN, fromBundleTree(ORIGIN, tree.root, tree.assets, '1.0.0', 0))
  return storage
}

const manifest = (): Extract<ReturnType<typeof parseManifest>, { ok: true }>['manifest'] => {
  const parsed = parseManifest(manifestJson())
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.manifest
}

describe('the refusals of an app origin', () => {
  it('a pinned app, for a path it does not hold', async () => {
    const handler = await createAppRequestHandler(await installed(), ORIGIN)
    const response = await handler(new Request(UNDECLARED))
    expect(response.status).toBe(404)
    expectBound(response)
  })

  it('a pinned app whose files cannot be served', async () => {
    const handler = await createAppRequestHandler(memoryStorage(), ORIGIN)
    expectBound(await handler(new Request(`${ORIGIN}/`)))
  })

  it('an app served live, for a path it does not list and for a file its host refuses', async () => {
    const handler = createLiveRequestHandler({
      origin: ORIGIN, manifest: manifest(), declaration: undefined, content: undefined, onBadData: () => {},
      fetchNetwork: async () => ({ status: 403, body: null })
    })
    expectBound(await handler(new Request(UNDECLARED)))
    const response = await handler(new Request(`${ORIGIN}/index.html`))
    expect(response.status).toBe(403)
    expectBound(response)
  })

  it('a retired app', async () => {
    let handler: AppRequestHandler | undefined
    const session = { protocol: { isProtocolHandled: () => false, unhandle: vi.fn(), handle: (_scheme: string, next: AppRequestHandler) => { handler = next } } } as unknown as Session
    retireAppOrigin(session, ORIGIN)
    expectBound(await (handler as AppRequestHandler)(new Request(`${ORIGIN}/`)), "default-src 'none'; frame-ancestors 'none'; sandbox")
  })
})
