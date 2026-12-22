// Asks the program which models it offers, over the session command with `initialize` and no turn, so no model is called. What it answers is untrusted input: it is
// parsed into a list of well-formed entries with every string capped and cleaned, and nothing else it printed is kept, passed on or reported.
import type { OrivonNative } from '../../../contracts/index.js'
import { PROGRAM } from './declaration.js'
import { DETECT_MAX_CHARS, DETECT_TIMEOUT_MS, EFFORT_LEVELS, MAX_DETECTED_MODELS, MAX_MODEL_DESCRIPTION_CHARS, MAX_MODEL_ID_CHARS, MAX_MODEL_NAME_CHARS } from './limits.js'
import type { EffortLevel } from './limits.js'

/** One model the program lists, as it is kept: the id it is set with, what it calls it, and what it takes. */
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
export type DetectionFailure = 'not-started' | 'timeout' | 'no-answer' | 'too-large' | 'refused' | 'unreadable' | 'no-models'

export type Detection = { readonly ok: true, readonly models: readonly DetectedModel[] } | { readonly ok: false, readonly failure: DetectionFailure }

const REQUEST_ID = 'orivon-models'
const QUESTION = JSON.stringify({ type: 'control_request', request_id: REQUEST_ID, request: { subtype: 'initialize' } })

/** An id the program is set with: it starts with a letter or digit and holds no space, quote or path separator. */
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
  readonly timeoutMs?: number
  readonly maxChars?: number
}

/** Asks and ends the program. Never throws and never leaves it running. */
export async function askForModels (native: OrivonNative, options: AskOptions = {}): Promise<Detection> {
  const maxChars = options.maxChars ?? DETECT_MAX_CHARS
  let connection
  try {
    connection = await native.connect({ program: PROGRAM.name, command: 'session' })
  } catch {
    return { ok: false, failure: 'not-started' }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const reading = (async (): Promise<Detection> => {
      const reader = connection.lines.getReader()
      let size = 0
      for (;;) {
        const step = await reader.read()
        if (step.done) return { ok: false, failure: 'no-answer' }
        size += step.value.length
        if (size > maxChars) return { ok: false, failure: 'too-large' }
        const answer = answerIn(step.value.trim())
        if (answer === undefined) continue
        if ('failure' in answer) return { ok: false, failure: answer.failure }
        const models = parseModels(answer.list)
        return models.length === 0 ? { ok: false, failure: 'no-models' } : { ok: true, models }
      }
    })().catch((): Detection => ({ ok: false, failure: 'no-answer' }))
    connection.send(QUESTION).catch(() => undefined)
    return await Promise.race([reading, new Promise<Detection>((resolve) => { timer = setTimeout(() => { resolve({ ok: false, failure: 'timeout' }) }, options.timeoutMs ?? DETECT_TIMEOUT_MS) })])
  } finally {
    clearTimeout(timer)
    await connection.close().catch(() => undefined)
  }
}
