// A browser socket and a bridge that hands them out, standing in for orivonIntegration.net in the host document.
import type { BridgeSocket, ComponentNetBridge } from '../../integration-component-net.js'

export class FakeBridgeSocket implements BridgeSocket {
  remoteAddress = '93.184.216.34'
  remotePort = 80
  localAddress = '10.1.1.1'
  localPort = 50_000
  consumed = 0
  written: Uint8Array[] = []
  ended = false
  aborted = false
  closed = 0
  noDelay: boolean | undefined
  keepAlive: [boolean, number | undefined] | undefined
  failWrite: unknown
  /** Sends back what it is written, as an echo server does. */
  echo = false
  #data: Array<(chunk: Uint8Array) => void> = []
  #readEnd: Array<(code: string | undefined, platformCode?: string) => void> = []
  #fatal: Array<(code: string) => void> = []

  onData = (listener: (chunk: Uint8Array) => void): void => { this.#data.push(listener) }
  onReadEnd = (listener: (code: string | undefined, platformCode?: string) => void): void => { this.#readEnd.push(listener) }
  onFatal = (listener: (code: string) => void): void => { this.#fatal.push(listener) }
  reportConsumed = (bytes: number): void => { this.consumed += bytes }
  write = async (chunk: Uint8Array): Promise<void> => {
    if (this.failWrite !== undefined) throw this.failWrite
    this.written.push(chunk)
    if (this.echo) this.receive(...chunk)
  }

  endWrite = async (): Promise<void> => { this.ended = true }
  abortWrite = (): void => { this.aborted = true }
  close = async (): Promise<void> => { this.closed += 1 }
  setNoDelay = async (on: boolean): Promise<void> => { this.noDelay = on }
  setKeepAlive = async (on: boolean, delay?: number): Promise<void> => { this.keepAlive = [on, delay] }

  receive (...bytes: number[]): void { for (const listener of this.#data) listener(new Uint8Array(bytes)) }
  peerEnds (code?: string, platformCode?: string): void { for (const listener of this.#readEnd) listener(code, platformCode) }
  fail (code: string): void { for (const listener of this.#fatal) listener(code) }
}

export function fakeBridge (options: { echo?: boolean } = {}): ComponentNetBridge & { sockets: FakeBridgeSocket[], connects: Array<{ host: string, port: number }>, looked: string[], refuse: unknown } {
  const bridge = {
    sockets: [] as FakeBridgeSocket[],
    connects: [] as Array<{ host: string, port: number }>,
    looked: [] as string[],
    refuse: undefined as unknown,
    netConnect: async (opts: { host: string, port: number }): Promise<BridgeSocket> => {
      bridge.connects.push(opts)
      if (bridge.refuse !== undefined) throw bridge.refuse
      const socket = new FakeBridgeSocket()
      socket.echo = options.echo === true
      bridge.sockets.push(socket)
      return socket
    },
    netLookup: async (opts: { hostname: string }) => {
      bridge.looked.push(opts.hostname)
      if (bridge.refuse !== undefined) throw bridge.refuse
      return [{ address: '93.184.216.34', family: 'IPv4' as const }]
    }
  }
  return bridge
}
