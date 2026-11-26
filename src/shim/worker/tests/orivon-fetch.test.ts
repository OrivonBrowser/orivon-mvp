// `orivon.fetch` in a Worker: a call of its own at the top of the Worker's orivon that always rejects `unavailable`, as `orivon.pay` does from a forked
// child, and never reaches the page.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOrivonClient } from '../orivon-client.js'
import { type OrivonServer, serveOrivon } from '../orivon-server.js'

let server: OrivonServer | undefined
let channel: MessageChannel | undefined

afterEach(async () => {
  await server?.dispose()
  channel?.port2.close()
  server = undefined
})

type Fetch = (input?: unknown, init?: unknown) => Promise<unknown>

function connect (orivon: object): { fetch: Fetch } {
  channel = new MessageChannel()
  server = serveOrivon(channel.port1, orivon)
  return createOrivonClient(channel.port2) as unknown as { fetch: Fetch }
}

describe('orivon.fetch from a Worker', () => {
  it('is a call at the top of the Worker\'s orivon, the same function every time, and never a thenable', async () => {
    const client = connect({})
    expect(typeof client.fetch).toBe('function')
    expect(client.fetch).toBe(client.fetch)
    expect((client.fetch as unknown as { then?: unknown }).then).toBeUndefined()
    expect(await Promise.resolve(client.fetch)).toBe(client.fetch)
    expect(Object.getOwnPropertyDescriptor(client, 'fetch')?.value).toBe(client.fetch)
  })

  it('rejects unavailable, as a rejection and never a throw, with whatever it is asked', async () => {
    const client = connect({})

    for (const args of [[], ['x.example'], ['x.example', { method: 'HEAD' }], [5], ['x.example', { signal: new AbortController().signal }]]) {
      let pending: Promise<unknown> | undefined
      expect(() => { pending = client.fetch(...args) }).not.toThrow()
      await expect(pending).rejects.toMatchObject({ name: 'OrivonError', code: 'unavailable' })
    }
  })

  it('names the Worker in its message and carries no platform code', async () => {
    const client = connect({})
    const error = await client.fetch('x.example').catch((caught: unknown) => caught) as Error & { platformCode?: unknown }

    expect(error).toBeInstanceOf(Error)
    expect(error.message).toMatch(/Worker/)
    expect(error.platformCode).toBeUndefined()
  })

  it('never sends the call to the page: the page\'s own orivon.fetch is not reached', async () => {
    const reached = vi.fn(async () => new Response('x'))
    const client = connect({ fetch: reached })

    await client.fetch('x.example').catch(() => undefined)
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(reached).not.toHaveBeenCalled()
  })
})
