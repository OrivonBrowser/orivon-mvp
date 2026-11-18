// One running program and the bridge it is connected to: the unit a conversation is kept in. Opening a session starts the bridge, writes the
// file that names it and the file of the instructions (each readable by the person alone), and starts the program with the fixed flags and the
// allowed environment; ending it stops the program and its children, closes the bridge and removes the files. What the program prints, what the
// bridge is asked and the program's end all arrive in one queue, in order.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import type { ModelTool } from '../model-providers/model-types.js'
import { parseLine } from './cli-events.js'
import type { CliEvent, StartupRefusal } from './cli-events.js'
import { EventQueue } from './event-queue.js'
import { bridgeConfigText, instructionsText, launchArguments } from './launch-args.js'
import { BRIDGE_TOOL_PREFIX, MAX_LINE_BYTES } from './limits.js'
import type { EffortLevel } from './limits.js'
import { startBridge } from './mcp-bridge.js'
import type { Bridge, BridgeCall, Refusal } from './mcp-bridge.js'
import { killTree } from './process-kill.js'
import type { Program } from './program-finder.js'
import { startProgram } from './run-program.js'

export type SessionEvent =
  | { readonly kind: 'line', readonly event: CliEvent }
  | { readonly kind: 'call', readonly call: BridgeCall }
  | { readonly kind: 'abandoned', readonly call: BridgeCall }
  | { readonly kind: 'exit', readonly code: number | null }
  | { readonly kind: 'oversize' }

export interface OpenParams {
  readonly program: Program
  readonly env: Readonly<Record<string, string>>
  /** The folder that holds the private folder of each session. */
  readonly workDir: string
  readonly key: string
  readonly fingerprint: string
  readonly model: string
  /** The reasoning effort the program is started with; none when it is not set. */
  readonly effort?: EffortLevel
  readonly instructions: string | undefined
  readonly tools: readonly ModelTool[]
  readonly now: () => number
  readonly onRefused?: (why: Refusal) => void
  /** Told why the program's first event was refused, once, by the read that refuses it. */
  readonly onStartRefused?: (why: StartupRefusal) => void
}

/** How much of what the program wrote to its error output is kept, to tell why it failed. */
const ERROR_TAIL = 4096

export class ClaudeSession {
  /** The signature of every message the program holds, the answers it gave among them. */
  signatures: string[] = []
  /** The tool calls the program waits on, by the id the caller was given. */
  readonly pending = new Map<string, BridgeCall>()
  busy = false
  lastUsedAt: number
  /** Whether the first event of the program has been checked. */
  started = false
  /** Called by the read that finds the first event not what was asked for. */
  onStartRefused?: (why: StartupRefusal) => void
  errors = ''
  private closing: Promise<void> | undefined

  constructor (
    readonly key: string,
    readonly fingerprint: string,
    readonly version: string,
    readonly expectedTools: ReadonlySet<string>,
    readonly queue: EventQueue<SessionEvent>,
    private readonly child: ChildProcess,
    private readonly bridge: Bridge,
    private readonly dir: string,
    now: number
  ) {
    this.lastUsedAt = now
  }

  /** The program's process id, for the checks that it is gone. */
  get pid (): number | undefined {
    return this.child.pid
  }

  get ended (): boolean {
    return this.closing !== undefined
  }

  /** Writes a line to the program's input; a program that has gone is found out by its end event, not here. */
  send (line: string): void {
    this.child.stdin?.write(line)
  }

  /** Stops the program and its children, closes the bridge and removes the session's folder. */
  async end (): Promise<void> {
    this.closing ??= (async () => {
      this.child.stdin?.end()
      await Promise.all([killTree(this.child), this.bridge.close()])
      rmSync(this.dir, { recursive: true, force: true })
    })()
    await this.closing
  }
}

/** Starts the bridge and the program for a conversation. Nothing is sent yet. */
export async function openSession (params: OpenParams): Promise<ClaudeSession> {
  mkdirSync(params.workDir, { recursive: true, mode: 0o700 })
  const dir = mkdtempSync(join(params.workDir, 'run-'))
  const queue = new EventQueue<SessionEvent>()
  const bridge = await startBridge({
    tools: params.tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: JSON.parse(tool.parameters) as Record<string, unknown> })),
    onCall: (call) => { queue.push({ kind: 'call', call }) },
    onAbandoned: (call) => { queue.push({ kind: 'abandoned', call }) },
    ...(params.onRefused === undefined ? {} : { onRefused: params.onRefused })
  }).catch((error: unknown) => {
    rmSync(dir, { recursive: true, force: true })
    throw error
  })
  const configPath = join(dir, 'bridge.json')
  const instructionsPath = join(dir, 'instructions.txt')
  try {
    writeFileSync(configPath, bridgeConfigText(bridge.url, bridge.token), { mode: 0o600 })
    writeFileSync(instructionsPath, instructionsText(params.instructions), { mode: 0o600 })
  } catch (error) {
    await bridge.close().catch(() => undefined)
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  const toolNames = params.tools.map((tool) => tool.name)
  const args = [...params.program.leadingArgs, ...launchArguments({ model: params.model, ...(params.effort === undefined ? {} : { effort: params.effort }), instructionsPath, bridgeConfigPath: configPath, toolNames })]
  const child = startProgram(params.program.path, args, { env: params.env, cwd: dir })
  const live = new ClaudeSession(params.key, params.fingerprint, params.program.version, new Set(toolNames.map((name) => `${BRIDGE_TOOL_PREFIX}${name}`)), queue, child, bridge, dir, params.now())
  if (params.onStartRefused !== undefined) live.onStartRefused = params.onStartRefused
  let buffer = ''
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    buffer += chunk
    for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
      const event = parseLine(buffer.slice(0, at).trim())
      buffer = buffer.slice(at + 1)
      if (event !== undefined) live.queue.push({ kind: 'line', event })
    }
    if (buffer.length > MAX_LINE_BYTES) {
      buffer = ''
      live.queue.push({ kind: 'oversize' })
    }
  })
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => { live.errors = `${live.errors}${chunk}`.slice(-ERROR_TAIL) })
  child.stdin?.on('error', () => undefined)
  child.once('error', () => { live.queue.push({ kind: 'exit', code: null }) })
  child.once('close', (code) => { live.queue.push({ kind: 'exit', code }) })
  return live
}
