// Bundled against the shim by ./e2e-node-net-dns-http-tls.test.ts into the fixture app's page script: `http.WebSocket`, Node's
// WebSocket client, against a WebSocket server the test runs on loopback (`globalThis.httpWebSocketUrl`). The cases are a
// socket that opens, carries a text message out and its echo back as a `MessageEvent`, and closes by the page's own call
// with a code and a reason that a `CloseEvent` reports, then a socket the server closes with a code and a reason of its
// own, and the checks `http` makes of `setMaxIdleHTTPParsers`. `http.CloseEvent` and `http.MessageEvent` are the page's.
import * as http from 'http'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a call that should have thrown threw, in the fields an app branches on; `threw: false` when it returned. */
export type Raised = { threw: false } | { threw: true, name: string, code: string | undefined, message: string }

/** What a `CloseEvent` carries, and whether it is an instance of `http.CloseEvent`. */
export interface Closing { type: string, code: number, reason: string, wasClean: boolean, isCloseEvent: boolean }

export interface WebSocketResults {
  /** `http.CloseEvent` and `http.MessageEvent` against the page's globals, and the four `readyState` constants. */
  readonly identities?: Outcome<{ closeEvent: boolean, messageEvent: boolean, states: number[] }>
  /** A socket that sends a text message and is closed by the page: its state before the handshake, after it and after the close, and the echo. */
  readonly echo?: Outcome<{
    stateBefore: number
    stateOpen: number
    stateClosed: number
    url: string
    protocol: string
    extensions: string
    message: { type: string, data: unknown, isMessageEvent: boolean }
    closing: Closing
  }>
  /** A socket the server closes: the close it reports. */
  readonly serverClose?: Outcome<{ stateClosed: number, closing: Closing }>
  /** `setMaxIdleHTTPParsers` of a good value and of each kind of bad one. */
  readonly idleParsers?: Outcome<Record<string, Raised>>
  readonly error?: string
}

type Socket = InstanceType<typeof http.WebSocket>

interface CloseLike { type: string, code: number, reason: string, wasClean: boolean }
interface MessageLike { type: string, data: unknown }

const url = (): string => (globalThis as unknown as { httpWebSocketUrl: string }).httpWebSocketUrl

function raises (step: () => unknown): Raised {
  try {
    step()
    return { threw: false }
  } catch (error) {
    const { name, code, message } = error as { name: string, code?: string, message: string }
    return { threw: true, name, code, message }
  }
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

/** A socket and what it will report: its handshake, its first message and its close, each as a promise made before any of them can happen. */
interface Connection {
  readonly socket: Socket
  readonly stateBefore: number
  readonly opened: Promise<void>
  readonly message: Promise<MessageLike & { isMessageEvent: boolean }>
  readonly closed: Promise<Closing>
}

function connect (address: string): Connection {
  const socket = new http.WebSocket(address)
  const stateBefore = socket.readyState
  const opened = new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => { resolve() }, { once: true })
    socket.addEventListener('close', (event) => { reject(new Error(`closed before it opened, code ${String((event as unknown as CloseLike).code)}`)) }, { once: true })
  })
  const message = new Promise<MessageLike & { isMessageEvent: boolean }>((resolve) => {
    socket.addEventListener('message', (event) => {
      const { type, data } = event as unknown as MessageLike
      resolve({ type, data, isMessageEvent: event instanceof http.MessageEvent })
    }, { once: true })
  })
  const closed = new Promise<Closing>((resolve) => {
    socket.addEventListener('close', (event) => {
      const { type, code, reason, wasClean } = event as unknown as CloseLike
      resolve({ type, code, reason, wasClean, isCloseEvent: event instanceof http.CloseEvent })
    }, { once: true })
  })
  return { socket, stateBefore, opened, message, closed }
}

function identities (): NonNullable<WebSocketResults['identities']> {
  return {
    closeEvent: http.CloseEvent === (globalThis as unknown as { CloseEvent: unknown }).CloseEvent,
    messageEvent: http.MessageEvent === (globalThis as unknown as { MessageEvent: unknown }).MessageEvent,
    states: [http.WebSocket.CONNECTING, http.WebSocket.OPEN, http.WebSocket.CLOSING, http.WebSocket.CLOSED]
  }
}

async function echo (): Promise<NonNullable<WebSocketResults['echo']>> {
  const connection = connect(url())
  await connection.opened
  const { socket } = connection
  const { readyState: stateOpen, protocol, extensions } = socket
  socket.send('hello orivon')
  const message = await connection.message
  socket.close(4001, 'done here')
  const closing = await connection.closed
  return { stateBefore: connection.stateBefore, stateOpen, stateClosed: socket.readyState, url: socket.url, protocol, extensions, message, closing }
}

/** The server closes the socket when it is sent `close:<code>:<reason>`. */
async function serverClose (): Promise<NonNullable<WebSocketResults['serverClose']>> {
  const connection = connect(url())
  await connection.opened
  connection.socket.send('close:4002:server says bye')
  const closing = await connection.closed
  return { stateClosed: connection.socket.readyState, closing }
}

function idleParsers (): NonNullable<WebSocketResults['idleParsers']> {
  const set = (value: unknown): void => { http.setMaxIdleHTTPParsers(value as number) }
  return {
    five: raises(() => { set(5) }),
    zero: raises(() => { set(0) }),
    negative: raises(() => { set(-1) }),
    string: raises(() => { set('5') }),
    fraction: raises(() => { set(1.5) })
  }
}

async function run (): Promise<WebSocketResults> {
  return {
    identities: await attempt(identities),
    echo: await attempt(echo),
    serverClose: await attempt(serverClose),
    idleParsers: await attempt(idleParsers)
  }
}

;(globalThis as unknown as { httpWebSocketE2e: { run: () => Promise<WebSocketResults> } }).httpWebSocketE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
