// What the tests that start a session share: the fixture program that stands in for Claude Code (test/integrations/claude-code-fixture.mjs), run
// by this Node as a native program so every check of the finder still applies, a config file the test rewrites between calls, and a way to read
// an answer to its end.
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ModelFinal, ModelItem, ModelMessage, ModelRequest } from '../../model-providers/model-types.js'
import type { ProviderContext } from '../../standard-router.js'
import type { Program } from '../program-finder.js'

export const FIXTURE = fileURLToPath(new URL('../../../../../test/integrations/claude-code-fixture.mjs', import.meta.url))

/**
 * The time a test that starts the fixture program is given. Each call starts a Node program, and the first also starts one to be asked which models
 * it offers: a few hundred milliseconds on an idle machine, and past vitest's 5 s on a loaded one.
 */
export const STARTS_PROGRAMS_MS = 30_000

export interface FixtureRun {
  readonly dir: string
  readonly workDir: string
  readonly program: Program
  /** Rewrites the fixture's config. */
  configure (config: Record<string, unknown>): void
  /** What each start of the fixture recorded of itself, with the system prompt it read from its file. */
  starts (): Array<{ pid: number, args: string[], envNames: string[], cwd: string, configMode: number, instructionsFile: string | null, instructions: string | null, instructionsMode: number | null, bridge: { url: string, authorized: boolean } }>
  /** Each user turn the fixture read, whether it began with a slash (what the real program would run as a command), and the pictures it held (only when it held any). */
  turns (): Array<{ pid: number, text: string, command: boolean, pictures?: Array<{ mediaType: string, bytes: number }> }>
  /** What each start of the fixture as the program that is asked which models it offers recorded of itself (the question's flags, the names of its environment, its folder). */
  asks (): Array<{ pid: number, args: string[], envNames: string[], cwd: string }>
  /** The id of the process the fixture's `script:hang` left running, if any. */
  grandchild (): number | undefined
  remove (): void
}

export function fixtureRun (config: Record<string, unknown> = {}): FixtureRun {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-claude-fixture-'))
  const workDir = join(dir, 'work')
  mkdirSync(workDir)
  const configPath = join(dir, 'config.json')
  const record = join(dir, 'record.jsonl')
  const turns = join(dir, 'turns.jsonl')
  const grandchildFile = join(dir, 'grandchild')
  const asks = join(dir, 'asks.jsonl')
  const write = (over: Record<string, unknown>): void => { writeFileSync(configPath, JSON.stringify({ record, turns, grandchildFile, asks, ...over })) }
  write(config)
  appendFileSync(record, '')
  appendFileSync(turns, '')
  appendFileSync(asks, '')
  return {
    dir,
    workDir,
    program: { path: process.execPath, leadingArgs: [FIXTURE, '--fixture-config', configPath], pathKind: 'test-program', format: 'elf', version: '2.1.296' },
    configure: write,
    starts: () => readFileSync(record, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line)),
    turns: () => readFileSync(turns, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line)),
    asks: () => readFileSync(asks, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line)),
    grandchild: () => { try { return Number(readFileSync(grandchildFile, 'utf8')) } catch { return undefined } },
    remove: () => { rmSync(dir, { recursive: true, force: true }) }
  }
}

export const user = (text: string): ModelMessage => ({ role: 'user', parts: [{ type: 'text', text }] })
export const assistant = (...parts: ModelMessage['parts'][number][]): ModelMessage => ({ role: 'assistant', parts })
export const toolResult = (toolCallId: string, text: string): ModelMessage => ({ role: 'tool', toolCallId, parts: [{ type: 'text', text }] })
/** A picture part of `length` bytes, none of them the same as the next. */
export const picture = (length: number, mediaType = 'image/png'): ModelMessage['parts'][number] => ({ type: 'image', mediaType, data: Uint8Array.from({ length }, (_, at) => at % 251) })
export const withPictures = (message: ModelMessage, ...pictures: ModelMessage['parts'][number][]): ModelMessage => ({ ...message, parts: [...message.parts, ...pictures] })

export const TIME_TOOL = { name: 'get_time', description: 'Tells the time.', parameters: '{"type":"object","properties":{"query":{"type":"string"}}}' }
export const request = (input: ModelMessage[], over: Partial<ModelRequest> = {}): ModelRequest => ({ model: 'haiku', instructions: 'Answer briefly.', input, ...over })
/** A request that names no model: the provider's own choice answers it. */
export const unnamed = (input: ModelMessage[], over: Partial<ModelRequest> = {}): ModelRequest => ({ instructions: 'Answer briefly.', input, ...over })

export const context = (signal: AbortSignal = new AbortController().signal, deadlineMs = 30_000): ProviderContext => ({ depth: 0, deadlineAt: Date.now() + deadlineMs, signal })

export interface Read {
  readonly items: ModelItem[]
  readonly final: ModelFinal | undefined
  readonly error: { code: string, platformCode?: string } | undefined
}

/** Reads a stream to its end, or to its failure. */
export async function read (stream: unknown): Promise<Read> {
  const items: ModelItem[] = []
  const iterator = (stream as AsyncIterable<ModelItem, ModelFinal>)[Symbol.asyncIterator]()
  try {
    for (;;) {
      const step = await iterator.next()
      if (step.done === true) return { items, final: step.value, error: undefined }
      items.push(step.value)
    }
  } catch (error) {
    return { items, final: undefined, error: error as Read['error'] }
  }
}

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

export async function until (condition: () => boolean, timeoutMs = 10_000): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (condition()) return true
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  return condition()
}

/** What the program answered to the question of which models it offers, in the shape the real one was recorded giving (`test/integrations/claude-code-models-answer.json`): fourteen models, one of them `default`. */
export const RECORDED_MODELS: unknown[] = (JSON.parse(readFileSync(fileURLToPath(new URL('../../../../../test/integrations/claude-code-models-answer.json', import.meta.url)), 'utf8')) as { response: { response: { models: unknown[] } } }).response.response.models
