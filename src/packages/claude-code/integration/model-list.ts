// The models of the person's Claude Code as the browser keeps them: what the program said it offers (`detect-models.ts`), or the fixed fallback list
// when it did not, the id a request that names no model runs with, the effort a model may be given, and the keeping of the answer per program
// (its path and its version). Plain TypeScript: the question, the library's catalogue of limits and the clock are handed in.
import type { ModelEntry } from '../../../standards/llm/model-types.js'
import type { Detection, DetectedModel, DetectionFailure } from './detect.js'
import { CLAUDE_MODELS, DEFAULT_MODEL_ID, DETECT_RETRY_MS, DETECTED_CONTEXT_TOKENS, DETECTED_OUTPUT_TOKENS } from './limits.js'
import type { EffortLevel } from './limits.js'

/**
 * One model of the list. `entry` is what `LLM_0_1` lists of it. The rest is read by the browser's own screens and by the call that starts a session, and is
 * never part of the answer to a caller.
 */
export interface ClaudeModel {
  readonly entry: ModelEntry
  readonly description: string
  /** The model the id stands for today; an empty string when the program did not say, and for the fallback list. */
  readonly resolvedModel: string
  /** The efforts the model takes, lowest first. None for a model the program says takes no effort and for every model of the fallback list, whose efforts are not known. */
  readonly effortLevels: readonly EffortLevel[]
}

/** Why a list is the fallback: what the question came to, or that no program could be found to ask. */
export type FallbackReason = DetectionFailure | 'no-program'

export interface ClaudeModelList {
  readonly models: readonly ClaudeModel[]
  /** `detected`: the program listed them. `fallback`: it did not (`why` says why). `not-asked`: nothing has asked it yet, so the fallback list stands. */
  readonly source: 'detected' | 'fallback' | 'not-asked'
  /** For `fallback`, why: a fixed word. Empty otherwise. */
  readonly why: FallbackReason | ''
  /** The id a request that names no model is run with. */
  readonly defaultId: string
}

/** The id a request that names no model runs with: the program's own `default` when it lists one, else the first it lists. */
export function defaultIdOf (models: readonly ClaudeModel[]): string {
  return models.find((model) => model.entry.id === DEFAULT_MODEL_ID)?.entry.id ?? models[0]?.entry.id ?? ''
}

const listOf = (models: readonly ClaudeModel[], source: ClaudeModelList['source'], why: ClaudeModelList['why']): ClaudeModelList => ({ models, source, why, defaultId: defaultIdOf(models) })

/** The list when the program did not give its own: its three aliases, with no effort known for any. */
export function fallbackList (why: FallbackReason | 'not-asked'): ClaudeModelList {
  const models = CLAUDE_MODELS.map((entry): ClaudeModel => ({ entry: { ...entry }, description: '', resolvedModel: '', effortLevels: [] }))
  return why === 'not-asked' ? listOf(models, 'not-asked', '') : listOf(models, 'fallback', why)
}

/** A detected model as an entry: the program states no window or output limit, so each gets the figures of the fallback list. Every one reads pictures and calls tools, as the program does in a session. */
export function modelOf (detected: DetectedModel): ClaudeModel {
  return { entry: { id: detected.id, name: detected.name, contextTokens: DETECTED_CONTEXT_TOKENS, outputTokens: DETECTED_OUTPUT_TOKENS, tools: true, images: true }, description: detected.description, resolvedModel: detected.resolvedModel, effortLevels: detected.effortLevels }
}

/** The list a detection came to: the program's own, or the fallback with the word that says why. */
export function listFrom (detection: Detection): ClaudeModelList {
  return detection.ok ? listOf(detection.models.map(modelOf), 'detected', '') : fallbackList(detection.failure)
}

/** One entry of `models()`: what the program says of the model, and the maker's public id of the model it stands for when the program named it. */
export function listedEntry (model: ClaudeModel): ModelEntry & { readonly known?: { readonly id: string, readonly name: string } } {
  return { ...model.entry, ...(model.resolvedModel === '' ? {} : { known: { id: model.resolvedModel, name: model.entry.name } }) }
}

/** The model of the list a request runs with: the one it names, or the list's default when it names none; undefined when it names one the list does not hold. */
export function chosenFrom (list: ClaudeModelList, requested: string | undefined): ClaudeModel | undefined {
  const id = requested ?? list.defaultId
  return list.models.find((model) => model.entry.id === id)
}

/** The model a request runs with: the one it names; when it names none, the one the person chose while the list still holds it, else the list's default. Undefined when it names a model the list does not hold. */
export function runsFrom (list: ClaudeModelList, requested: string | undefined, preferred: string | undefined): ClaudeModel | undefined {
  if (requested !== undefined) return chosenFrom(list, requested)
  return chosenFrom(list, preferred !== undefined && list.models.some((model) => model.entry.id === preferred) ? preferred : undefined)
}

/** `wanted` when `model` lists it, else undefined: an effort a model does not take is never passed to the program. */
export function effortFor (model: ClaudeModel, wanted: string | undefined): EffortLevel | undefined {
  return model.effortLevels.find((level) => level === wanted)
}

export interface ModelDetectorDeps {
  /** Asks the program which models it offers. */
  readonly ask: () => Promise<Detection>
  readonly now: () => number
}

export interface ModelDetector {
  /** The list of the program: asked once and then held. A program that gave none is not asked again for `DETECT_RETRY_MS`. */
  list (): Promise<ClaudeModelList>
  /** The list last made, without asking: the fallback, `not-asked`, before there is one. */
  held (): ClaudeModelList
  /** Drops what is held, so the next `list` asks the program again; the list shown stays until the new answer replaces it. A list being made is left to finish and is not kept. */
  forget (): void
}

export function createModelDetector (deps: ModelDetectorDeps): ModelDetector {
  let made: { readonly list: ClaudeModelList, readonly at: number } | undefined
  let asking: Promise<ClaudeModelList> | undefined
  let latest: ClaudeModelList = fallbackList('not-asked')
  // A generation moves on at each `forget`, so an answer that was being made when it was called is not kept as the answer after it.
  let generation = 0

  return {
    async list () {
      if (made !== undefined && (made.list.source === 'detected' || deps.now() - made.at < DETECT_RETRY_MS)) return made.list
      if (asking !== undefined) return await asking
      const started = generation
      const run: Promise<ClaudeModelList> = (async (): Promise<ClaudeModelList> => {
        const list = listFrom(await deps.ask())
        if (started === generation) {
          made = { list, at: deps.now() }
          latest = list
        }
        return list
      })().finally(() => { if (asking === run) asking = undefined })
      asking = run
      return await run
    },
    held: () => latest,
    forget: () => {
      generation += 1
      made = undefined
      asking = undefined
    }
  }
}
