import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { decideByConnecting } from '../decide-by-connecting.js'

const servers: Server[] = []
afterEach(() => { for (const server of servers.splice(0)) server.close() })

async function listen (onRequest: (head: string) => string | undefined): Promise<number> {
  const server = createServer((socket) => {
    let head = ''
    socket.on('data', (chunk) => {
      head += chunk.toString('latin1')
      if (!head.includes('\r\n\r\n')) return
      const answer = onRequest(head)
      if (answer !== undefined) socket.write(answer)
    })
    socket.on('error', () => {})
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

describe('having a front decide a name by asking it for a connection', () => {
  it('sends a signed-in CONNECT for the name on the secure port and returns once the front answers', async () => {
    const heads: string[] = []
    const port = await listen((head) => { heads.push(head); return 'HTTP/1.1 403 Forbidden\r\n\r\n' })
    await decideByConnecting(port, { username: 'orivon', password: 'secret' }, 'name.eth', 5_000)
    expect(heads).toHaveLength(1)
    expect(heads[0]).toContain('CONNECT name.eth:443 HTTP/1.1')
    expect(heads[0]).toContain(`Proxy-Authorization: Basic ${Buffer.from('orivon:secret').toString('base64')}`)
  })

  it('returns after the wait when the front never answers, and when nothing listens', async () => {
    const quiet = await listen(() => undefined)
    await decideByConnecting(quiet, { username: 'a', password: 'b' }, 'name.eth', 50)
    const closed = await listen(() => undefined)
    servers.pop()?.close()
    await decideByConnecting(closed, { username: 'a', password: 'b' }, 'name.eth', 50)
    expect(true).toBe(true)
  })
})
