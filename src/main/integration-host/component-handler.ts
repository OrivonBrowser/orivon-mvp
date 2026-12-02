// What a sealed host answers for a component integration: its own document and the files of the component's jco output, held as
// they were when the host started, and nothing else. No Electron import, so it runs under plain vitest.
import { createHash } from 'node:crypto'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { gluePathOf, outputFolderOf } from '../../integrations/component-files.js'
import { libraryImportsOf } from '@orivon/shim/wasi-p2/jco-output.js'
import { resolveUrl } from '../../loader/fetch/asset.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import { leafOf } from '../../loader/leaf-hash.js'
import { cspHeaderValue } from '../../loader/serve/csp.js'
import type { AppRequestHandler } from '../../loader/serve/serve.js'
import { resolveVerifiedBundle } from '../../loader/serve/serve.js'
import type { HostSource } from './host-handler.js'

/** Where the host's own document is served; the host answers it itself, whatever the bundle holds. */
export const COMPONENT_DOCUMENT_PATH = '/.orivon-integration/component.html'

/** The component a host runs: the declared module, as a path in the site's bundle, and the SHA-256 the declaration states for it. */
export interface ComponentSource {
  readonly module: string
  readonly hash: string
  /** The libraries the site declares. Those the component's glue imports are held with it and their output served beside it. */
  readonly libraries?: readonly LibrarySource[]
}

/** A library a component may link: the id its site declares it under, its module as a path in the bundle, and the SHA-256 the declaration states for it. */
export interface LibrarySource {
  readonly declared: string
  readonly module: string
  readonly hash: string
}

const DOCUMENT = '<!doctype html><meta charset="utf-8"><title>integration</title>'
const TYPES: Readonly<Record<string, string>> = { js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', wasm: 'application/wasm', json: 'application/json' }

const refusal = (reason: string): Response =>
  new Response(`Orivon: ${reason}`, { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } })

/** The canonical path of the module, or null when the declaration names none this origin can serve. */
export function modulePathOf (origin: string, module: string): string | null {
  const resolved = resolveUrl(module, `${origin}/`)
  if (resolved === null || originFromUrl(resolved) !== origin) return null
  const path = entryCanonicalPath(origin, module)
  return path !== null && path.endsWith('.wasm') ? path : null
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

interface Held {
  /** Every file this start serves, as read and checked here; the modules among them are checked and not served. */
  readonly files: Map<string, Uint8Array>
  readonly modules: Set<string>
}

/**
 * Reads the module and every file of its output folder once, and checks each: the module against the hash the declaration states
 * and against its leaf in the pin, every other file against its leaf. The bytes added to `held` are the bytes checked. Returns why not,
 * or undefined.
 */
async function holdOutput (source: HostSource, origin: string, pin: PinRecord, part: { readonly module: string, readonly hash: string }, held: Held): Promise<string | undefined> {
  const modulePath = modulePathOf(origin, part.module)
  if (modulePath === null) return 'the declared module is not a .wasm file of the bundle'
  const folder = outputFolderOf(modulePath)
  const wanted = pin.assets.filter((asset) => asset.path === modulePath || asset.path.startsWith(folder))
  if (!wanted.some((asset) => asset.path === modulePath)) return 'the declared module is not in the files that were accepted'
  if (!wanted.some((asset) => asset.path === gluePathOf(modulePath))) return 'the module has no jco output beside it'
  for (const asset of wanted) {
    const bytes = await source.storage.readAsset(origin, asset.path)
    if (bytes === undefined) return `${asset.path} cannot be read`
    const leaf = await leafOf(asset.path, bytes.byteLength, [bytes]).catch(() => undefined)
    if (leaf !== asset.leaf) return `${asset.path} is not the file that was accepted`
    if (asset.path === modulePath && sha256(bytes) !== part.hash) return 'the module is not the file its declaration names'
    held.files.set(asset.path, bytes)
  }
  held.modules.add(modulePath)
  return undefined
}

type Holding = { readonly ok: true, readonly held: Held } | { readonly ok: false, readonly reason: string }

/** The component's output, and the output of each library its glue imports that the site declares, each held as `holdOutput` does. */
async function holdComponent (source: HostSource, origin: string, pin: PinRecord, component: ComponentSource): Promise<Holding> {
  const held: Held = { files: new Map(), modules: new Set() }
  const reason = await holdOutput(source, origin, pin, component, held)
  if (reason !== undefined) return { ok: false, reason }
  const glue = held.files.get(gluePathOf(modulePathOf(origin, component.module) as string))
  for (const link of glue === undefined ? [] : libraryImportsOf(new TextDecoder().decode(glue))) {
    const library = component.libraries?.find((candidate) => candidate.declared === link.declared)
    // A library the site does not declare is left for the Worker to report by name when it links.
    const why = library === undefined ? undefined : await holdOutput(source, origin, pin, library, held)
    if (why !== undefined) return { ok: false, reason: `the library ${link.declared}: ${why}` }
  }
  return { ok: true, held }
}

/**
 * The handler of one component host start. It serves the host's document and the files of the output folder, and of each library the
 * glue links, from the bytes read and checked here, never a second read; the modules themselves are checked and not served (a browser
 * cannot instantiate a component). Every other request, the rest of the bundle included, is refused, so what the Worker can load is
 * the checked folders; a service worker's script is refused too, as a page host refuses it, since the glue the folder holds is the publisher's code.
 */
export async function createComponentHandler (source: HostSource, origin: string, component: ComponentSource): Promise<AppRequestHandler> {
  const resolved = await resolveVerifiedBundle(source.storage, origin)
  if (!resolved.ok) return async () => refusal(resolved.reason)
  if (resolved.pin.bundleHash !== source.bundleHash) return async () => refusal('the files held for this integration are not the ones that were accepted')
  const holding = await holdComponent(source, origin, resolved.pin, component)
  if (!holding.ok) return async () => refusal(holding.reason)
  const { held } = holding
  const policy = cspHeaderValue([], [])
  const answer = (body: BodyInit, type: string): Response => new Response(body, {
    headers: { 'content-type': type, 'content-security-policy': policy, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }
  })
  return async (request) => {
    if (request.method !== 'GET' || originFromUrl(request.url) !== origin) return refusal('this host serves only its own files')
    if (request.headers.get('service-worker') === 'script') return refusal('an integration page runs no service worker')
    const { pathname } = new URL(request.url)
    if (pathname === COMPONENT_DOCUMENT_PATH) return answer(DOCUMENT, 'text/html; charset=utf-8')
    const bytes = held.modules.has(pathname) ? undefined : held.files.get(pathname)
    if (bytes === undefined) return refusal('this host serves only its own files')
    return answer(new Uint8Array(bytes), TYPES[pathname.slice(pathname.lastIndexOf('.') + 1)] ?? 'application/octet-stream')
  }
}
