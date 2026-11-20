// The models of the person's Claude Code as the browser keeps them: what the program said it offers (`detect-models.ts`), or the fixed fallback list
// when it did not, the id a request that names no model runs with, the effort a model may be given, and the keeping of the answer per program
// (its path and its version). Plain TypeScript: the question, the library's catalogue of limits and the clock are handed in.
import type { Catalogue } from '../model-providers/model-lists.js'
import type { ModelEntry } from '../model-providers/model-types.js'
import type { Detection, DetectedModel, DetectionFailure } from './detect-models.js'
import { CLAUDE_MODELS, DEFAULT_MODEL_ID, DETECT_RETRY_MS, DETECTED_CONTEXT_TOKENS, DETECTED_OUTPUT_TOKENS } from './limits.js'
import type { EffortLevel } from './limits.js'
import type { Program } from './program-finder.js'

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

/** A detected model with the window and output limit the library's catalogue states for the model it resolves to, or the fallback list's figures when it does not know it. Every one reads pictures and calls tools, as the program does with the flags a session is started with. */
export function modelOf (detected: DetectedModel, catalogue: Catalogue | undefined): ClaudeModel {
  const known = catalogue?.get(detected.resolvedModel)
  const contextTokens = known?.contextTokens ?? DETECTED_CONTEXT_TOKENS
  const outputTokens = Math.min(known?.outputTokens ?? DETECTED_OUTPUT_TOKENS, contextTokens)
  return { entry: { id: detected.id, name: detected.name, contextTokens, outputTokens, tools: true, images: true }, description: detected.description, resolvedModel: detected.resolvedModel, effortLevels: detected.effortLevels }
}

/** The list a detection came to: the program's own, or the fallback with the word that says why. */
export function listFrom (detection: Detection, catalogue: Catalogue | undefined): ClaudeModelList {
  return detection.ok ? listOf(detection.models.map((model) => modelOf(model, catalogue)), 'detected', '') : fallbackList(detection.failure)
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
  readonly ask: (program: Program) => Promise<Detection>
  /** The library's limits for the models of the Anthropic service; undefined when it cannot be read. */
  readonly catalogue: () => Promise<Catalogue | undefined>
  readonly now: () => number
}

export interface ModelDetector {
  /** The list for `program`: asked once for each path and version, and then held. A program that gave none is not asked again for `DETECT_RETRY_MS`. */
  list (program: Program): Promise<ClaudeModelList>
  /** The list last made, without asking: the fallback, `not-asked`, before there is one. */
  held (): ClaudeModelList
  /** Drops everything held, so the next `list` asks the program again; the list shown stays until the new answer replaces it. A list being made is left to finish and is not kept. */
  forget (): void
  /** Drops everything held and the list shown: it is `not-asked` again. */
  reset (): void
}

export function createModelDetector (deps: ModelDetectorDeps): ModelDetector {
  const made = new Map<string, { readonly list: ClaudeModelList, readonly at: number }>()
  const asking = new Map<string, Promise<ClaudeModelList>>()
  let latest: ClaudeModelList = fallbackList('not-asked')
  // A generation moves on at each `forget`, so an answer that was being made when it was called is not kept as the answer after it.
  let generation = 0

  return {
    async list (program) {
      const key = `${program.path}\n${program.leadingArgs.join('\n')}\n${program.version}`
      const kept = made.get(key)
      if (kept !== undefined && (kept.list.source === 'detected' || deps.now() - kept.at < DETECT_RETRY_MS)) {
        latest = kept.list
        return kept.list
      }
      const running = asking.get(key)
      if (running !== undefined) return await running
      const started = generation
      const run: Promise<ClaudeModelList> = (async (): Promise<ClaudeModelList> => {
        const detection = await deps.ask(program)
        const catalogue = detection.ok ? await deps.catalogue().catch(() => undefined) : undefined
        const list = listFrom(detection, catalogue)
        if (started === generation) {
          made.set(key, { list, at: deps.now() })
          latest = list
        }
        return list
      })().finally(() => { if (asking.get(key) === run) asking.delete(key) })
      asking.set(key, run)
      return await run
    },
    held: () => latest,
    forget: () => {
      generation += 1
      made.clear()
      asking.clear()
    },
    reset: () => {
      generation += 1
      made.clear()
      asking.clear()
      latest = fallbackList('not-asked')
    }
  }
}
