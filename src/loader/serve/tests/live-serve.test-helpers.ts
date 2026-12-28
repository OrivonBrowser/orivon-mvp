// What the tests of the live handler share: an app of two files, the tree it declares, and a verifier that serves them.

import { vi } from 'vitest'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { leafOf } from '../../leaf-hash.js'
import { parseManifest } from '../../manifest/manifest.js'
import { createLiveRequestHandler } from '../live-serve.js'
import type { LiveServeDeps } from '../live-serve.js'
import { manifestJson, ORIGIN, utf8 } from '../../tests/test-helpers.js'

export const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
export const FILES: Record<string, string> = { '/index.html': '<h1>hello</h1>', '/app.js': 'run()', [MANIFEST_PATH]: manifestJson({ assets: ['app.js'] }) }

export async function declared (): Promise<{ bundleHash: string, leaves: Array<{ path: string, leaf: string }> }> {
  const leaves = await Promise.all(Object.entries(FILES).map(async ([path, text]) => ({ path, leaf: await leafOf(path, utf8(text).length, [utf8(text)]) })))
  return { bundleHash: `sha256:${'a'.repeat(64)}`, leaves }
}

export interface Seen { url: string, headers: Record<string, string>, method: string }

export function manifestOf (overrides: Record<string, unknown> = {}): NonNullable<LiveServeDeps['manifest']> {
  const parsed = parseManifest(manifestJson({ assets: ['app.js'], ...overrides }))
  if (!parsed.ok) throw new Error(parsed.reason)
  return parsed.manifest
}

/** A verifier that serves FILES and notes what it was asked. */
export function verifier (answer?: (url: string, seen: Seen) => Response | undefined): { fetchVerified: LiveServeDeps['fetchVerified'], seen: Seen[] } {
  const seen: Seen[] = []
  return {
    seen,
    fetchVerified: async (url, init) => {
      const entry: Seen = { url, headers: init.headers, method: init.method }
      seen.push(entry)
      const custom = answer?.(url, entry)
      if (custom !== undefined) return custom
      const body = FILES[new URL(url).pathname]
      if (body === undefined) return new Response('not found', { status: 404 })
      const range = init.headers['range']
      if (range !== undefined) return new Response(body.slice(1, 4), { status: 206, headers: { 'content-range': `bytes 1-3/${body.length}`, 'content-length': '3' } })
      return new Response(body, { status: 200, headers: { 'content-length': String(body.length), 'content-type': 'application/octet-stream' } })
    }
  }
}

export async function handlerOver (overrides: Partial<LiveServeDeps> = {}, used = verifier()): Promise<{ handle: (path: string, init?: RequestInit) => Promise<Response>, seen: Seen[], badData: ReturnType<typeof vi.fn> }> {
  const badData = vi.fn()
  const handler = createLiveRequestHandler({ origin: ORIGIN, manifest: manifestOf(), declaration: await declared(), content: CID, fetchVerified: used.fetchVerified, onBadData: badData, ...overrides })
  return { handle: async (path, init) => await handler(new Request(`${ORIGIN}${path}`, init)), seen: used.seen, badData }
}
