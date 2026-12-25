import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { partitionFor } from '../../../broker/grants/origin-hash.js'
import type { AppRequestHandler } from '../../serve/serve.js'

// Deleting a site stops serving it even when its pin answered for it: its next visit is a first visit.

function fakeSession (): Session & { handlers: Map<string, AppRequestHandler> } {
  const handled = new Set<string>()
  const handlers = new Map<string, AppRequestHandler>()
  return {
    protocol: {
      isProtocolHandled: (scheme: string) => handled.has(scheme),
      unhandle: (scheme: string) => { handled.delete(scheme); handlers.delete(scheme) },
      handle: (scheme: string, handler: AppRequestHandler) => { handled.add(scheme); handlers.set(scheme, handler) }
    },
    handlers
  } as unknown as Session & { handlers: Map<string, AppRequestHandler> }
}

afterEach(() => { vi.doUnmock('electron'); vi.resetModules() })

describe('forgetServingFor', () => {
  it('ends serving a pinned origin, which endLiveFor leaves alone, and its handler then refuses', async () => {
    const session = fakeSession()
    const partitions: string[] = []
    vi.doMock('electron', () => ({ session: { fromPartition: (name: string) => { partitions.push(name); return session } } }))
    const serve = await import('../serve.js')
    serve.registerAppOrigin(session, 'https://kept.example', async () => new Response('the app'))
    expect(serve.isOriginPinnedSync('https://kept.example')).toBe(true)

    await serve.endLiveFor('https://kept.example')
    expect(serve.isOriginServedFromCacheSync('https://kept.example')).toBe(true)

    await serve.forgetServingFor('https://kept.example')
    expect(serve.isOriginServedFromCacheSync('https://kept.example')).toBe(false)
    expect(serve.isOriginPinnedSync('https://kept.example')).toBe(false)
    expect(partitions).toEqual([partitionFor('https://kept.example')])
    const answer = await session.handlers.get('https')!(new Request('https://kept.example/app.js'))
    expect(answer.status).toBe(404)
    expect(answer.headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'; sandbox")
    expect(answer.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await answer.text()).not.toContain('the app')
  })

  it('creates no session for an origin that was never served', async () => {
    const fromPartition = vi.fn()
    vi.doMock('electron', () => ({ session: { fromPartition } }))
    const serve = await import('../serve.js')
    await serve.forgetServingFor('https://never.example')
    expect(fromPartition).not.toHaveBeenCalled()
  })
})
