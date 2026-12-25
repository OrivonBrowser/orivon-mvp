// A sealed host as a process the supervisor keeps running: the adapter gives an offscreen view the few members of
// `HostProcess` the supervisor uses, and `HostSupervisor` is the supervisor over it. See README.md's Design notes for
// why the supervisor's own start message is dropped here and when a host counts as exited.
import { ProcessSupervisor } from '../verifier/process-supervisor.js'
import type { HostProcess, ProcessDeps, ProcessEvents } from '../verifier/process-supervisor.js'

/** The main end of the channel: the slice of `MessagePortMain` this file uses. */
export interface HostPort {
  postMessage: (message: unknown) => void
  on: (event: 'message', listener: (event: { readonly data: unknown, readonly ports?: ReadonlyArray<{ readonly close: () => void }> }) => void) => unknown
  start: () => void
  close: () => void
}

/** A pair of ports: the main end stays here, the other goes to the host's document. */
export interface HostChannel {
  readonly port1: HostPort
  readonly port2: unknown
}

/** What the adapter needs of an opened host, with no Electron in it so the adapter runs under plain vitest. */
export interface OpenedHost {
  /** The operating system's id of the host's renderer. */
  readonly pid: number
  /** Hands the document its end of the channel. */
  readonly deliverPort: (port: unknown) => void
  /** Closes the view; the host's end is reported through `onGone` when it is destroyed. */
  readonly close: () => void
  /** The one place the host's end is reported: the renderer died or the contents were destroyed. Called with the exit code. */
  readonly onGone: (listener: (code: number) => void) => void
  /**
   * For a host that is opened before its script has run (a Worker, which starts once it has its channel): settles when the script has run, or with why it never did, before `onGone` is told.
   * Never rejects. A host without it ran its script while it opened.
   */
  readonly up?: Promise<HostOpened>
}

export interface HostProcessDeps {
  /** `stopped` is aborted when the host is killed before it opened, so a document still loading can be closed. */
  readonly open: (stopped: AbortSignal) => Promise<OpenedHost>
  readonly channel: () => HostChannel
  /** Told every failed open as it happens, with no bound: where the pool counts failed starts (it does), leave it out. */
  readonly log?: (message: string) => void
  /** Writes `text` for a log and for the caller of `opened`: the engine's reason for a host that did not open quotes the address it was asked to load, which a private session must not keep. */
  readonly hide?: (text: string) => string
}

/** How a start ended: the document is up, its script has run and it holds its channel, or the host could not be made. */
export type HostOpened = { readonly ok: true } | { readonly ok: false, readonly reason: string }

export interface HostProcessAdapter extends HostProcess {
  /** The main end of the channel, once the document holds the other; undefined before that and after the host exits. */
  readonly port: HostPort | undefined
  /** Settles once, never rejects. */
  readonly opened: Promise<HostOpened>
  readonly exited: boolean
  /** Why the host could not be opened, as `opened` says it; set before the exit is reported, so what hears the exit knows that the host never was up. Undefined for a host that opened. */
  readonly openFailure: string | undefined
}

/** Messages held for a document that has no channel yet; past this the oldest are dropped, as a document that never comes up must not grow memory. */
const MAX_QUEUED = 64
const FAILED_EXIT_CODE = 1

type MessageListener = (message: unknown) => void
type ExitListener = (code: number) => void

const isStart = (message: unknown): boolean =>
  typeof message === 'object' && message !== null && (message as { readonly type?: unknown }).type === 'start'

/**
 * Starts opening the host at once and answers the supervisor's calls over the channel when it is up. `kill` closes the view;
 * the exit is reported when the view is gone (`onGone`), or at once when the host never opened. Exactly one exit is reported.
 */
export function createHostProcess (deps: HostProcessDeps): HostProcessAdapter {
  const messageListeners: MessageListener[] = []
  const exitListeners: ExitListener[] = []
  const queued: unknown[] = []
  let opened: OpenedHost | undefined
  let port: HostPort | undefined
  let exited = false
  let killed = false
  let closing = false
  let openFailure: string | undefined
  const stopped = new AbortController()

  /** Closes the view once, however many of the ways to end reach it. */
  const closeHost = (): void => {
    if (closing || opened === undefined) return
    closing = true
    opened.close()
  }

  const finish = (code: number): void => {
    if (exited) return
    exited = true
    queued.length = 0
    const held = port
    port = undefined
    try { held?.close() } catch { /* already closed */ }
    try { closeHost() } catch { /* already closed */ }
    for (const listener of exitListeners) listener(code)
  }

  const connect = (host: OpenedHost): void => {
    const channel = deps.channel()
    channel.port1.on('message', (event) => {
      if (exited) return
      // The channel carries plain data: a message that brings a port is dropped and the port closed, so the document cannot open a second way in.
      if (event.ports !== undefined && event.ports.length > 0) {
        for (const extra of event.ports) {
          try { extra.close() } catch { /* already closed */ }
        }
        return
      }
      for (const listener of messageListeners) listener(event.data)
    })
    channel.port1.start()
    port = channel.port1
    host.deliverPort(channel.port2)
    for (const message of queued.splice(0)) channel.port1.postMessage(message)
  }

  const hidden = (text: string): string => deps.hide?.(text) ?? text

  const result = deps.open(stopped.signal).then(
    async (host): Promise<HostOpened> => {
      opened = host
      host.onGone((code) => { finish(code) })
      if (killed || exited) {
        closeHost()
        return { ok: false, reason: 'the host was stopped before it opened' }
      }
      connect(host)
      // The time a document has to provide its codes counts from `opened`, so a script that has still to be fetched and run is waited for.
      const up: HostOpened = host.up === undefined ? { ok: true } : await host.up
      if (up.ok) return up
      if (killed) return { ok: false, reason: 'the host was stopped before it opened' }
      openFailure = hidden(up.reason)
      return { ok: false, reason: openFailure }
    },
    (error: unknown): HostOpened => {
      // A host the pool stopped while it opened did not fail to open: no line, no strike.
      if (killed) {
        finish(0)
        return { ok: false, reason: 'the host was stopped before it opened' }
      }
      const reason = hidden(error instanceof Error ? error.message : String(error))
      openFailure = reason
      deps.log?.(`[integration-host] a host could not be opened: ${reason}`)
      finish(FAILED_EXIT_CODE)
      return { ok: false, reason }
    }
  ).catch((error: unknown): HostOpened => {
    openFailure = hidden(String(error))
    finish(FAILED_EXIT_CODE)
    return { ok: false, reason: openFailure }
  })

  return {
    get port () { return port },
    get exited () { return exited },
    get openFailure () { return openFailure },
    opened: result,
    get pid () { return opened?.pid },
    postMessage: (message) => {
      // The supervisor greets every process it starts; a document starts itself, so there is nobody to read it.
      if (exited || isStart(message)) return
      if (port !== undefined) { port.postMessage(message); return }
      queued.push(message)
      if (queued.length > MAX_QUEUED) queued.shift()
    },
    on: ((event: 'message' | 'exit', listener: MessageListener & ExitListener): void => {
      if (event === 'message') messageListeners.push(listener)
      else exitListeners.push(listener)
    }) as HostProcess['on'],
    kill: () => {
      if (exited || killed) return false
      killed = true
      stopped.abort()
      if (opened === undefined) return true
      try { closeHost() } catch { finish(0) }
      return true
    }
  }
}

/** What a host document says, once the channel's own protocol (the inbound channel) reads it; here only that it is an object with a type. */
export interface HostMessage {
  readonly type: string
}

export interface HostSupervisorEvents extends ProcessEvents {
  message?: (message: HostMessage) => void
}

export type HostSupervisorDeps = ProcessDeps<Record<string, never>, HostSupervisorEvents>

export class HostSupervisor extends ProcessSupervisor<Record<string, never>, HostMessage, HostSupervisorEvents> {
  constructor (deps: HostSupervisorDeps) {
    super(deps, { noun: 'integration host', log: '[integration-host]' })
  }

  protected accepts (message: unknown): message is HostMessage {
    return typeof message === 'object' && message !== null && typeof (message as { readonly type?: unknown }).type === 'string'
  }

  protected receive (message: HostMessage): void {
    this.deps.events.message?.(message)
  }
}
