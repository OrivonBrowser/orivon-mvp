import { describe, expect, it, vi } from 'vitest'
import type { TcpServer, TcpSocket } from '../../../../contracts/index.js'
import { QUEUE_MAX, RESTART_BACKOFF_MS, createApiPort } from '../api-port.js'
import { SWARM_API_PORT } from '../declaration.js'

const socket = (name: string): TcpSocket => ({ id: name, closed: new Promise<void>(() => {}), close: vi.fn(async () => {}) } as unknown as TcpSocket)

/** A listener the page can be given: what comes to it is `push`ed, and it ends, or fails, by `lose`. */
function serverOf () {
  let push: (connection: TcpSocket) => void = () => {}
  let lose: (error?: Error) => void = () => {}
  const incoming = new ReadableStream<TcpSocket>({ start (controller) { push = (connection) => { controller.enqueue(connection) }; lose = (error) => { if (error === undefined) controller.close(); else controller.error(error) } } })
  const server = { id: 'held', closed: new Promise<void>(() => {}), close: vi.fn(async () => {}), localAddress: '127.0.0.1', localPort: SWARM_API_PORT, connections: incoming } as unknown as TcpServer
  return { server, push, lose }
}

function rig (wake: () => Promise<unknown> = async () => {}) {
  const { server, push, lose } = serverOf()
  const listen = vi.fn(async () => server)
  const condition = vi.fn()
  let clock = 1_000
  const woken = vi.fn(wake)
  const port = createApiPort({ listen, port: SWARM_API_PORT, wake: woken, condition, now: () => clock })
  return { port, push, lose, listen, condition, woken, server, advance: (ms: number) => { clock += ms } }
}

const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

async function next (stream: ReadableStream<TcpSocket>): Promise<TcpSocket | undefined> {
  const reader = stream.getReader()
  const read = await reader.read()
  reader.releaseLock()
  return read.done ? undefined : read.value
}

describe('the Swarm node\'s API port, held by the page', () => {
  it('takes the port for this computer alone and reports nothing while it holds it', async () => {
    const parts = rig()
    expect(await parts.port.hold()).toBe(true)
    expect(parts.listen).toHaveBeenCalledWith({ port: SWARM_API_PORT, scope: 'local' })
    expect(parts.condition).toHaveBeenCalledWith('port')
  })

  it.each([[{ code: 'denied' }, `the browser did not give it its API port ${String(SWARM_API_PORT)}`], [new Error('in use'), `its API port ${String(SWARM_API_PORT)} is taken by another program or integration`]])('reports why it cannot take the port, and names the port (%j)', async (error, words) => {
    const parts = rig()
    parts.listen.mockRejectedValueOnce(error)
    expect(await parts.port.hold()).toBe(false)
    expect(parts.condition).toHaveBeenCalledWith('port', words)
  })

  it('takes the port at a start that finds it free after the program that held it let go, and clears the words', async () => {
    const parts = rig()
    parts.listen.mockRejectedValueOnce(new Error('in use'))
    expect(await parts.port.hold()).toBe(false)
    await parts.port.ensure()
    expect(parts.listen).toHaveBeenCalledTimes(2)
    expect(parts.condition).toHaveBeenLastCalledWith('port')
    const first = socket('first')
    parts.push(first)
    await tick()
    expect((await parts.port.listener().connections.getReader().read()).value).toBe(first)
  })

  it('fails a start that finds the port still taken with the words that name the port, so the node never starts without it', async () => {
    const parts = rig()
    parts.listen.mockRejectedValue(new Error('in use'))
    await expect(parts.port.ensure()).rejects.toThrow(`its API port ${String(SWARM_API_PORT)} is taken by another program or integration`)
    expect(parts.condition).toHaveBeenLastCalledWith('port', expect.stringContaining(String(SWARM_API_PORT)))
    parts.listen.mockRejectedValue(Object.assign(new Error('refused'), { code: 'denied' }))
    await expect(parts.port.ensure()).rejects.toThrow(`the browser did not give it its API port ${String(SWARM_API_PORT)}`)
  })

  it.each([['closes', undefined], ['fails', new Error('the listener failed')]])('asks for the port again at the next start when the listener it held %s on its own, and clears the words once it has it', async (_how, error) => {
    const parts = rig()
    expect(await parts.port.hold()).toBe(true)
    parts.lose(error)
    await tick()
    expect(parts.condition).toHaveBeenLastCalledWith('port', `its API port ${String(SWARM_API_PORT)} is taken by another program or integration`)
    expect(() => parts.port.listener()).toThrow()
    const again = serverOf()
    parts.listen.mockResolvedValueOnce(again.server)
    await parts.port.ensure()
    expect(parts.listen).toHaveBeenCalledTimes(2)
    expect(parts.condition).toHaveBeenLastCalledWith('port')
    const first = socket('first')
    again.push(first)
    await tick()
    expect((await parts.port.listener().connections.getReader().read()).value).toBe(first)
  })

  it('fails a start that finds the listener ended and the port taken since, with the words that name the port', async () => {
    const parts = rig()
    await parts.port.hold()
    parts.lose()
    await tick()
    parts.listen.mockRejectedValue(new Error('in use'))
    await expect(parts.port.ensure()).rejects.toThrow(`its API port ${String(SWARM_API_PORT)} is taken by another program or integration`)
    expect(parts.listen).toHaveBeenCalledTimes(2)
    expect(parts.condition).toHaveBeenLastCalledWith('port', `its API port ${String(SWARM_API_PORT)} is taken by another program or integration`)
  })

  it('reports nothing about a listener that ends because the page gave the port back', async () => {
    const parts = rig()
    await parts.port.hold()
    await parts.port.close()
    parts.lose()
    await tick()
    expect(parts.condition).not.toHaveBeenCalledWith('port', expect.anything())
  })

  it('asks for the port once when a start comes while the page\'s own first try is not settled, and not at all when it holds it', async () => {
    const parts = rig()
    const first = parts.port.hold()
    await Promise.all([parts.port.ensure(), parts.port.ensure(), first])
    expect(parts.listen).toHaveBeenCalledTimes(1)
    await parts.port.ensure()
    expect(parts.listen).toHaveBeenCalledTimes(1)
  })

  it('wakes the node at a connection, and hands the node that connection, the first one included, in the order they came', async () => {
    const parts = rig()
    await parts.port.hold()
    const first = socket('first')
    const second = socket('second')
    parts.push(first)
    parts.push(second)
    await tick()
    expect(parts.woken).toHaveBeenCalled()
    const listener = parts.port.listener()
    expect(listener).toMatchObject({ localPort: SWARM_API_PORT, localAddress: '127.0.0.1' })
    const reader = listener.connections.getReader()
    expect((await reader.read()).value).toBe(first)
    expect((await reader.read()).value).toBe(second)
  })

  it('gives the node a connection that comes after it asked for one', async () => {
    const parts = rig()
    await parts.port.hold()
    const reader = parts.port.listener().connections.getReader()
    const pending = reader.read()
    const late = socket('late')
    parts.push(late)
    expect((await pending).value).toBe(late)
  })

  it('leaves the port held when the node closes its listener', async () => {
    const parts = rig()
    await parts.port.hold()
    await parts.port.listener().close()
    expect(parts.server.close).not.toHaveBeenCalled()
  })

  it('gives a node that has ended nothing more, and the next node the connections after it', async () => {
    const parts = rig()
    await parts.port.hold()
    const old = parts.port.listener().connections.getReader()
    const waiting = old.read()
    parts.port.release()
    expect((await waiting).done).toBe(true)
    const fresh = parts.port.listener()
    const connection = socket('after')
    parts.push(connection)
    expect(await next(fresh.connections)).toBe(connection)
  })

  it('closes what waits for a node that cannot start, and every connection of the next five seconds without waking it, then tries again', async () => {
    const parts = rig(async () => { throw new Error('the node could not be set up') })
    await parts.port.hold()
    const waiting = socket('waiting')
    parts.push(waiting)
    await tick()
    await tick()
    expect(waiting.close).toHaveBeenCalled()
    const during = socket('during')
    parts.push(during)
    await tick()
    expect(during.close).toHaveBeenCalled()
    expect(parts.woken).toHaveBeenCalledTimes(1)
    parts.advance(RESTART_BACKOFF_MS)
    parts.push(socket('again'))
    await tick()
    expect(parts.woken).toHaveBeenCalledTimes(2)
  })

  it('closes a connection beyond the queue, which the node has not taken', async () => {
    const parts = rig(async () => await new Promise(() => {}))
    await parts.port.hold()
    const sockets = Array.from({ length: QUEUE_MAX + 1 }, (_, index) => socket(String(index)))
    for (const each of sockets) parts.push(each)
    await tick()
    await tick()
    expect(sockets.slice(0, QUEUE_MAX).every((each) => (each.close as ReturnType<typeof vi.fn>).mock.calls.length === 0)).toBe(true)
    expect(sockets[QUEUE_MAX]?.close).toHaveBeenCalled()
  })

  it('gives the port back and its connections that waited are closed', async () => {
    const parts = rig(async () => await new Promise(() => {}))
    await parts.port.hold()
    const waiting = socket('waiting')
    parts.push(waiting)
    await tick()
    await parts.port.close()
    expect(waiting.close).toHaveBeenCalled()
    expect(parts.server.close).toHaveBeenCalled()
  })

  it('refuses a listener before the port is held', () => {
    expect(() => rig().port.listener()).toThrow(/before its port is held/)
  })
})
