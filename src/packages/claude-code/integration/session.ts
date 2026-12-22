// One running program: the unit a conversation is kept in. Opening a session starts the program through `native` with the fixed command, tells it the instructions
// and the tool server, sets the model and effort, and confirms them; ending it closes the connection, which ends the program and everything it started. What the
// program prints, what it asks of the tools and its end all arrive in one queue, in order.
import type { NativeConnection, OrivonNative } from '../../../contracts/index.js'
import type { ModelTool } from '../../../standards/llm/model-types.js'
import { parseLine } from './cli-events.js'
import type { CliEvent, StartupRefusal } from './cli-events.js'
import { EventQueue } from './event-queue.js'
import { PROGRAM } from './declaration.js'
import { DEFAULT_INSTRUCTIONS, SERVER_NAME, START_TIMEOUT_MS, TOOL_PREFIX } from './limits.js'
import type { EffortLevel } from './limits.js'
import { createWire } from './wire.js'
import type { ToolCall, Wire } from './wire.js'

export type SessionEvent =
  | { readonly kind: 'line', readonly event: CliEvent }
  | { readonly kind: 'call', readonly call: ToolCall }
  | { readonly kind: 'abandoned', readonly call: ToolCall }
  | { readonly kind: 'exit', readonly code: number | null }

export interface OpenParams {
  readonly native: OrivonNative
  /** The version the version check read, which the program's first event must say again. */
  readonly version: string
  readonly key: string
  readonly fingerprint: string
  readonly model: string
  /** The reasoning effort the program is set to; none when it is not set. */
  readonly effort?: EffortLevel
  readonly instructions: string | undefined
  readonly tools: readonly ModelTool[]
  readonly now: () => number
  /** Told why the program's first event was refused, once, by the read that refuses it. */
  readonly onStartRefused?: (why: StartupRefusal) => void
  /** How long the program is given to answer the requests of the start; a test shortens it. */
  readonly startTimeoutMs?: number
}

export class ClaudeSession {
  /** The signature of every message the program holds, the answers it gave among them. */
  signatures: string[] = []
  /** The tool calls the program waits on, by the id the caller was given. */
  readonly pending = new Map<string, ToolCall>()
  busy = false
  lastUsedAt: number
  /** Whether the first event of the program has been checked. */
  started = false
  onStartRefused?: (why: StartupRefusal) => void
  errors = ''
  private closing: Promise<void> | undefined

  constructor (
    readonly key: string,
    readonly fingerprint: string,
    readonly version: string,
    readonly expectedTools: ReadonlySet<string>,
    readonly queue: EventQueue<SessionEvent>,
    private readonly connection: NativeConnection,
    private readonly wire: Wire,
    now: number
  ) {
    this.lastUsedAt = now
  }

  get ended (): boolean {
    return this.closing !== undefined
  }

  /** Writes a line to the program's input; a program that has gone is found out by its end event, not here. */
  send (line: string): void {
    this.connection.send(line.endsWith('\n') ? line.slice(0, -1) : line).catch(() => undefined)
  }

  /** Stops the program and everything it started. */
  async end (): Promise<void> {
    this.closing ??= (async () => {
      this.wire.close()
      await this.connection.close()
    })()
    await this.closing
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads the connection's lines into the queue and the protocol, until the program is gone. */
function pump (connection: NativeConnection, wire: Wire, queue: EventQueue<SessionEvent>, keepErrors: (errors: string) => void): void {
  void (async () => {
    try {
      const reader = connection.lines.getReader()
      for (;;) {
        const step = await reader.read()
        if (step.done) break
        const event = parseLine(step.value.trim())
        if (event !== undefined && !wire.take(event)) queue.push({ kind: 'line', event })
      }
    } catch {
      // A line past the browser's bound ends the connection; the program is gone either way.
    }
    const end = await connection.closed.catch(() => ({ code: null, errors: '' }))
    keepErrors(end.errors)
    wire.close()
    queue.push({ kind: 'exit', code: end.code })
  })()
}

const within = async <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('the program did not answer in time')) }, ms) })])
  } finally {
    clearTimeout(timer)
  }
}

/** Starts the program for a conversation and sets it up. No turn is sent yet. Throws when it cannot be started or does not take the setup, with the program ended. */
export async function openSession (params: OpenParams): Promise<ClaudeSession> {
  const connection = await params.native.connect({ program: PROGRAM.name, command: 'session' })
  const queue = new EventQueue<SessionEvent>()
  const wire = createWire({
    tools: params.tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: JSON.parse(tool.parameters) as Record<string, unknown> })),
    send: (line) => { connection.send(line).catch(() => undefined) },
    onCall: (call) => { queue.push({ kind: 'call', call }) },
    onAbandoned: (call) => { queue.push({ kind: 'abandoned', call }) }
  })
  const session = new ClaudeSession(params.key, params.fingerprint, params.version, new Set(params.tools.map((tool) => `${TOOL_PREFIX}${tool.name}`)), queue, connection, wire, params.now())
  if (params.onStartRefused !== undefined) session.onStartRefused = params.onStartRefused
  pump(connection, wire, queue, (errors) => { session.errors = errors })
  try {
    await within(params.startTimeoutMs ?? START_TIMEOUT_MS, (async () => {
      await wire.ask({ subtype: 'initialize', sdkMcpServers: [SERVER_NAME], systemPrompt: params.instructions === undefined || params.instructions === '' ? DEFAULT_INSTRUCTIONS : params.instructions })
      await wire.ask({ subtype: 'apply_flag_settings', settings: { model: params.model, ...(params.effort === undefined ? {} : { effortLevel: params.effort }) } })
      // The program takes any string for either, so what it applied is read back.
      const settings = await wire.ask({ subtype: 'get_settings' })
      const applied = isRecord(settings) && isRecord(settings['applied']) ? settings['applied'] : {}
      if (params.effort !== undefined && applied['effort'] !== undefined && applied['effort'] !== params.effort) throw new Error('the program did not take the effort')
    })())
  } catch (error) {
    await session.end()
    throw error
  }
  return session
}
