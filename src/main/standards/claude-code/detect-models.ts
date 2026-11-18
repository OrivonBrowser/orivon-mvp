// Asks the person's Claude Code which models it offers, and reads the answer as untrusted input. The program is started with the locked-down flags
// of a session and no prompt, is sent one control request (`initialize`) and is ended as soon as its control response has been read, or when the time
// or the bytes allowed run out. What it prints is parsed into a list of well-formed entries with every string capped and cleaned; nothing else it
// printed is kept, passed on or reported, and a failure is told by a fixed word.
import { detectionArguments } from './launch-args.js'
import { DETECT_MAX_BYTES, DETECT_TIMEOUT_MS, EFFORT_LEVELS, MAX_DETECTED_MODELS, MAX_MODEL_DESCRIPTION_CHARS, MAX_MODEL_ID_CHARS, MAX_MODEL_NAME_CHARS } from './limits.js'
import type { EffortLevel } from './limits.js'
import { killTree } from './process-kill.js'
import type { Program } from './program-finder.js'
import { startProgram } from './run-program.js'

/** One model the program lists, as it is kept: the id it is started with (`--model`), what it calls it, and what it takes. */
export interface DetectedModel {
  readonly id: string
  readonly name: string
  readonly description: string
  /** The model the id stands for today (`default` is one of the program's aliases for the account's recommended model), or an empty string when it did not say. */
  readonly resolvedModel: string
  /** The efforts the model takes, lowest first; none when the program says it takes no effort. */
  readonly effortLevels: readonly EffortLevel[]
}

/** Why no list came of the question, as a fixed word a report may state. */
export type DetectionFailure =
  /** The program could not be started. */
  | 'not-started'
  /** It said nothing in the time allowed. */
  | 'timeout'
  /** It ended without a control response (a version that does not take the question). */
  | 'no-answer'
  /** Its output passed the bytes allowed. */
  | 'too-large'
  /** Its control response was an error. */
  | 'refused'
  /** Its control response was not the shape the question has. */
  | 'unreadable'
  /** It listed no entry that was well formed. */
  | 'no-models'

export type Detection = { readonly ok: true, readonly models: readonly DetectedModel[] } | { readonly ok: false, readonly failure: DetectionFailure }

/** The question, as the line the program reads on its input. */
const REQUEST_ID = 'orivon-models'
const QUESTION = `${JSON.stringify({ type: 'control_request', request_id: REQUEST_ID, request: { subtype: 'initialize' } })}\n`

/** An id the program is started with: it starts with a letter or digit, so no id is ever read as a flag, and holds no space, quote or path separator. */
const ID = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]*$/

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** A line of words: control characters and line breaks become spaces, runs of white space one, and the end is cut at `max`. */
const wordsOf = (value: unknown, max: number): string => typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : ''

const idOf = (value: unknown): string => typeof value === 'string' && value.length <= MAX_MODEL_ID_CHARS && ID.test(value) ? value : ''

/** The efforts a model lists that the program takes, in their order and once each; none unless the entry says it takes effort. */
function effortsOf (entry: Record<string, unknown>): EffortLevel[] {
  if (entry['supportsEffort'] !== true || !Array.isArray(entry['supportedEffortLevels'])) return []
  const listed = new Set<unknown>(entry['supportedEffortLevels'])
  return EFFORT_LEVELS.filter((level) => listed.has(level))
}

/** The entries of a control response's list that are well formed, at most `MAX_DETECTED_MODELS`, each id once and in the program's order. */
export function parseModels (list: unknown): DetectedModel[] {
  if (!Array.isArray(list)) return []
  const models: DetectedModel[] = []
  const seen = new Set<string>()
  for (const raw of list) {
    if (models.length >= MAX_DETECTED_MODELS) break
    const entry = record(raw)
    const id = idOf(entry?.['value'])
    if (entry === undefined || id === '' || seen.has(id)) continue
    seen.add(id)
    models.push({
      id,
      name: wordsOf(entry['displayName'], MAX_MODEL_NAME_CHARS) || id,
      description: wordsOf(entry['description'], MAX_MODEL_DESCRIPTION_CHARS),
      resolvedModel: idOf(entry['resolvedModel']),
      effortLevels: effortsOf(entry)
    })
  }
  return models
}

/** What one line of the program's output says of the question: not its answer (`undefined`), a refusal, or the answer's list. */
function answerIn (line: string): { readonly failure: DetectionFailure } | { readonly list: unknown } | undefined {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return undefined
  }
  const message = record(parsed)
  const response = record(message?.['response'])
  if (message?.['type'] !== 'control_response' || response === undefined || response['request_id'] !== REQUEST_ID) return undefined
  if (response['subtype'] !== 'success') return { failure: 'refused' }
  const list = record(response['response'])?.['models']
  return Array.isArray(list) ? { list } : { failure: 'unreadable' }
}

export interface AskOptions {
  readonly env: Readonly<Record<string, string>>
  /** An empty folder to run the program in. */
  readonly cwd: string
  /** The time and the output bytes allowed; the bounds of `limits.ts` unless a test shortens them. */
  readonly timeoutMs?: number
  readonly maxBytes?: number
}

/** Starts the program, asks it which models it offers and ends it. Never throws and never leaves the program running. */
export async function askForModels (program: Program, options: AskOptions): Promise<Detection> {
  const timeoutMs = options.timeoutMs ?? DETECT_TIMEOUT_MS
  const maxBytes = options.maxBytes ?? DETECT_MAX_BYTES
  return await new Promise<Detection>((resolve) => {
    let done = false
    let bytes = 0
    let pending = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    let child: ReturnType<typeof startProgram>
    const finish = (result: Detection): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      child.stdin?.end()
      void killTree(child).finally(() => { resolve(result) }) // orivon:floating-ok -- killTree never rejects, and the answer is not waited for past the program's end
    }
    try {
      child = startProgram(program.path, [...program.leadingArgs, ...detectionArguments()], { env: options.env, cwd: options.cwd })
    } catch {
      resolve({ ok: false, failure: 'not-started' })
      return
    }
    timer = setTimeout(() => { finish({ ok: false, failure: 'timeout' }) }, timeoutMs)
    child.once('error', () => { finish({ ok: false, failure: 'not-started' }) })
    child.once('close', () => { finish({ ok: false, failure: 'no-answer' }) })
    child.stdin?.on('error', () => undefined)
    child.stderr?.resume()
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      if (done) return
      bytes += Buffer.byteLength(chunk)
      if (bytes > maxBytes) {
        finish({ ok: false, failure: 'too-large' })
        return
      }
      pending += chunk
      for (let at = pending.indexOf('\n'); at >= 0; at = pending.indexOf('\n')) {
        const answer = answerIn(pending.slice(0, at).trim())
        pending = pending.slice(at + 1)
        if (answer === undefined) continue
        if ('failure' in answer) {
          finish({ ok: false, failure: answer.failure })
          return
        }
        const models = parseModels(answer.list)
        finish(models.length === 0 ? { ok: false, failure: 'no-models' } : { ok: true, models })
        return
      }
    })
    child.stdin?.write(QUESTION)
  })
}
