// What the session of a page of Workers answers: the browser's blank document, the bootstrap every Worker starts from, and each member's own pinned
// files under a key of its own, for as long as it is a member. No Electron import, so it runs under plain vitest.
import type { AppRequestHandler } from '../../loader/serve/serve.js'
import { SHARED_HOST_ORIGIN, SHARED_MEMBER_PATH, SHARED_WORKER_PATH } from './shared-wire.js'

/** The policy of the document and of every Worker: script of this origin and nothing else from anywhere. */
export const SHARED_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'"

const BLANK = '<!doctype html><meta charset="utf-8"><title>Orivon</title>'

export interface SharedHostHandler {
  readonly answer: AppRequestHandler
  /** Serves `files`, a member's own handler, under `/m/<key>/`. */
  readonly add: (key: string, origin: string, files: AppRequestHandler) => void
  readonly remove: (key: string) => void
}

const answered = (body: ConstructorParameters<typeof Response>[0], type: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': type, 'content-security-policy': SHARED_CSP, 'x-content-type-options': 'nosniff' } })

const notFound = (): Response => answered('Orivon: nothing is served here', 'text/plain; charset=utf-8', 404)

export function createSharedHostHandler (bootstrap: () => Promise<string>): SharedHostHandler {
  const members = new Map<string, { readonly origin: string, readonly files: AppRequestHandler }>()

  const memberFile = async (request: Request, path: string, search: string): Promise<Response> => {
    const slash = path.indexOf('/', SHARED_MEMBER_PATH.length)
    const member = slash === -1 ? undefined : members.get(path.slice(SHARED_MEMBER_PATH.length, slash))
    if (member === undefined) return notFound()
    // The path is set, never resolved, so no spelling of it can name another origin than the member's.
    const url = new URL(member.origin)
    url.pathname = path.slice(slash)
    url.search = search
    // With the headers the engine sent, which the member's own handler judges a request by.
    const found = await member.files(new Request(url, { headers: request.headers }))
    if (found.status !== 200) return notFound()
    return answered(found.body, found.headers.get('content-type') ?? 'application/octet-stream')
  }

  return {
    add: (key, origin, files) => { members.set(key, { origin, files }) },
    remove: (key) => { members.delete(key) },
    answer: async (request) => {
      const url = new URL(request.url)
      if (url.origin !== SHARED_HOST_ORIGIN || request.method !== 'GET' || request.headers.get('service-worker') !== null) return notFound()
      if (url.pathname === '/' && url.search === '') return answered(BLANK, 'text/html; charset=utf-8')
      if (url.pathname === SHARED_WORKER_PATH) return answered(await bootstrap(), 'text/javascript; charset=utf-8')
      return url.pathname.startsWith(SHARED_MEMBER_PATH) ? await memberFile(request, url.pathname, url.search) : notFound()
    }
  }
}
