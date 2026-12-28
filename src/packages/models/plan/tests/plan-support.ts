// What stands in for the page's world in the tests of the plan: `orivon.secrets`, the page's storage, and the listener a browser is sent back to.
import type { OrivonNet, TcpServer, TcpSocket } from '../../../../contracts/index.js'
import { createPlanVault } from '../plan-vault.js'
import type { CipherStorage, PlanVault } from '../plan-vault.js'

const flipped = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)

export function fakeSecrets (state: { available?: boolean } = {}) {
  return {
    state,
    available: async (): Promise<boolean> => state.available !== false,
    encrypt: async (plain: Uint8Array): Promise<Uint8Array> => flipped(plain),
    decrypt: async (cipher: Uint8Array): Promise<Uint8Array> => flipped(cipher)
  }
}

export function mapStorage (kept: Map<string, string> = new Map()): CipherStorage & { readonly kept: Map<string, string> } {
  return {
    kept,
    get: async (id) => kept.get(id),
    set: async (id, ciphertext) => { kept.set(id, ciphertext) },
    delete: async (id) => { kept.delete(id) }
  }
}

/** A vault as one run of the page makes it; runs that share `storage` share what was kept. */
export const vaultOver = (storage: CipherStorage): PlanVault => createPlanVault(fakeSecrets(), storage)

/** The headers a tab's navigation to the redirect carries. */
export const NAVIGATION: Readonly<Record<string, string>> = { host: '127.0.0.1:1455', 'sec-fetch-dest': 'document', 'sec-fetch-mode': 'navigate' }

export const requestFor = (address: string, headers: Readonly<Record<string, string>> = NAVIGATION, method = 'GET'): string => {
  const { pathname, search } = new URL(address)
  return `${method} ${pathname}${search} HTTP/1.1\r\n${Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`).join('')}\r\n`
}

export function fakeNet (options: { readonly fails?: { code: string, platformCode?: string } } = {}) {
  const listens: Array<{ port: number, scope?: string | undefined }> = []
  let arrive: ((socket: TcpSocket) => void) | undefined
  let listening = false

  const listen: OrivonNet['listen'] = async (opts) => {
    listens.push(opts)
    if (options.fails !== undefined) throw Object.assign(new Error('refused'), options.fails)
    listening = true
    const connections = new ReadableStream<TcpSocket>({ start: (controller) => { arrive = (socket) => { controller.enqueue(socket) } }, cancel: () => { arrive = undefined } })
    return { connections, localAddress: '127.0.0.1', localPort: opts.port, close: async () => { listening = false } } as unknown as TcpServer
  }

  /** Connects, sends `chunks`, and resolves with everything the listener wrote once the connection is closed. */
  async function send (...chunks: string[]): Promise<string> {
    if (!listening || arrive === undefined) throw new Error('connection refused')
    let written = ''
    let closed: (text: string) => void = () => {}
    const response = new Promise<string>((resolve) => { closed = resolve })
    let input: ReadableStreamDefaultController<Uint8Array> | undefined
    const socket = {
      readable: new ReadableStream<Uint8Array>({ start: (controller) => { input = controller } }),
      writable: new WritableStream<Uint8Array>({ write: (bytes) => { written += new TextDecoder().decode(bytes) } }),
      close: async () => { closed(written) }
    } as unknown as TcpSocket
    for (const chunk of chunks) input?.enqueue(new TextEncoder().encode(chunk))
    arrive(socket)
    return await response
  }

  return { net: { listen }, listens, send, get listening () { return listening } }
}
