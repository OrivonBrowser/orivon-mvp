// Stand-ins for an opened host and its channel, so the adapter, the pool and the supervisor run under plain vitest.
import { vi } from 'vitest'
import type { Mock } from 'vitest'
import type { HostSpec } from '../host-pool.js'
import { createHostProcess } from '../host-process.js'
import type { HostChannel, HostPort, HostProcessAdapter, OpenedHost } from '../host-process.js'

export interface FakePort extends HostPort {
  readonly sent: unknown[]
  /** Delivers a message from the document, with the ports it brought. */
  arrive: (data: unknown, ports?: ReadonlyArray<{ readonly close: () => void }>) => void
  closed: boolean
  started: boolean
}

export function fakePort (): FakePort {
  let listener: Parameters<HostPort['on']>[1] | undefined
  const port: FakePort = {
    sent: [],
    closed: false,
    started: false,
    arrive: (data, ports) => { listener?.(ports === undefined ? { data } : { data, ports }) },
    postMessage: (message) => { port.sent.push(message) },
    on: (_event, next) => { listener = next },
    start: () => { port.started = true },
    close: () => { port.closed = true }
  }
  return port
}

export interface FakeHost {
  readonly opened: OpenedHost
  readonly delivered: unknown[]
  readonly closes: { count: number }
  /** The renderer is gone or the contents destroyed. */
  gone: (code?: number) => void
  /** Whether `close()` also destroys the contents, as a real view does. */
  destroyOnClose: boolean
}

export function fakeHost (pid = 1234, up?: OpenedHost['up']): FakeHost {
  let onGone: ((code: number) => void) | undefined
  const delivered: unknown[] = []
  const closes = { count: 0 }
  const host: FakeHost = {
    delivered,
    closes,
    destroyOnClose: true,
    gone: (code = 0) => { onGone?.(code) },
    opened: {
      pid,
      deliverPort: (port) => { delivered.push(port) },
      close: () => {
        closes.count += 1
        if (host.destroyOnClose) onGone?.(0)
      },
      onGone: (listener) => { onGone = listener },
      ...(up === undefined ? {} : { up })
    }
  }
  return host
}

export interface Rig {
  readonly adapter: HostProcessAdapter
  readonly host: FakeHost
  readonly port: FakePort
  readonly logs: string[]
  /** Lets `open()` settle. */
  open: () => void
  fail: (error: Error) => void
}

/** An adapter whose open is held until the test lets it settle. */
export function adapterRig (up?: OpenedHost['up']): Rig {
  const host = fakeHost(undefined, up)
  const port = fakePort()
  const logs: string[] = []
  let resolve: (value: OpenedHost) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const pending = new Promise<OpenedHost>((ok, no) => { resolve = ok; reject = no })
  const channel: HostChannel = { port1: port, port2: 'port2' }
  const adapter = createHostProcess({ open: async () => await pending, channel: () => channel, log: (message) => { logs.push(message) } })
  return { adapter, host, port, logs, open: () => { resolve(host.opened) }, fail: (error) => { reject(error) } }
}

/** `fork` for a pool: a fresh adapter per call, opening at once, each recorded. */
export function forkRig (): { fork: Mock<(spec: HostSpec) => HostProcessAdapter>, hosts: FakeHost[], ports: FakePort[] } {
  const hosts: FakeHost[] = []
  const ports: FakePort[] = []
  const fork = vi.fn((_spec: HostSpec): HostProcessAdapter => {
    const host = fakeHost(1000 + hosts.length)
    const port = fakePort()
    hosts.push(host)
    ports.push(port)
    return createHostProcess({ open: async () => host.opened, channel: () => ({ port1: port, port2: 'port2' }) })
  })
  return { fork, hosts, ports }
}
