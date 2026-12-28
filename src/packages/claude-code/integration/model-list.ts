// The models of the person's Claude Code as the browser keeps them: what the program said it offers (`detect-models.ts`), or the fixed fallback list
// when it did not, the id a request that names no model runs with, the effort a model may be given, and the keeping of the answer per program
// (its path and its version). The list the program gave last is kept in the page's storage and stands whenever the program cannot be asked, so a plan that is signed out
// still says which models are its own. Plain TypeScript: the question, the storage and the clock are handed in.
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
  /** `detected`: the program listed them, when last asked or earlier. `fallback`: it never did. `not-asked`: nothing has asked it yet, so the fallback list stands. */
  readonly source: 'detected' | 'fallback' | 'not-asked'
  /** Why the program gave no list when last asked: a fixed word. Empty when it gave one. */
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

/**
 * The maker's public name of a model, read from its id (`claude-opus-5-5` is Claude Opus 5.5), or the id itself. Never the program's display name: that is a word of its menu
 * (`Default (recommended)`), which tells whoever reads it which program answers.
 */
export function makerName (modelId: string): string {
  const parts = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[a-z0-9]+\])?$/.exec(modelId)
  if (parts === null) return modelId
  const [, family = '', major = '', minor] = parts
  return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor === undefined ? '' : `.${minor}`}`
}

/** One entry of `models()`: what the program says of the model, and the maker's public id and name of the model it stands for when the program named it. */
export function listedEntry (model: ClaudeModel): ModelEntry & { readonly known?: { readonly id: string, readonly name: string } } {
  return { ...model.entry, ...(model.resolvedModel === '' ? {} : { known: { id: model.resolvedModel, name: makerName(model.resolvedModel) } }) }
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

/** Where the list the program gave last is kept (`settings.ts`). */
export interface KeptModels {
  readonly models: () => readonly DetectedModel[]
  readonly setModels: (models: readonly DetectedModel[]) => void
}

export interface ModelDetectorDeps {
  /** Asks the program which models it offers. */
  readonly ask: () => Promise<Detection>
  readonly kept: KeptModels
  readonly now: () => number
}

export interface ModelDetector {
  /** The list of the program: asked once and then held. A program that gave none is not asked again for `DETECT_RETRY_MS`; meanwhile the list it gave last stands, or the fallback when it never gave one. */
  list (): Promise<ClaudeModelList>
  /** The list the program gave last, in this run or an earlier one, or undefined when it never gave one. */
  known (): ClaudeModelList | undefined
  /** The list last made, without asking: the one kept, or the fallback, `not-asked`, before there is one. */
  held (): ClaudeModelList
  /** Drops what is held, so the next `list` asks the program again; the list shown stays until the new answer replaces it. A list being made is left to finish and is not kept. */
  forget (): void
}

export function createModelDetector (deps: ModelDetectorDeps): ModelDetector {
  let made: { readonly list: ClaudeModelList, readonly at: number, readonly asked: boolean } | undefined
  let asking: Promise<ClaudeModelList> | undefined
  const known = (): ClaudeModelList | undefined => {
    const models = deps.kept.models()
    return models.length === 0 ? undefined : listOf(models.map(modelOf), 'detected', '')
  }
  let latest: ClaudeModelList = known() ?? fallbackList('not-asked')
  // A generation moves on at each `forget`, so an answer that was being made when it was called is not kept as the answer after it.
  let generation = 0

  return {
    async list () {
      if (made !== undefined && (made.asked || deps.now() - made.at < DETECT_RETRY_MS)) return made.list
      if (asking !== undefined) return await asking
      const started = generation
      const run: Promise<ClaudeModelList> = (async (): Promise<ClaudeModelList> => {
        const detection = await deps.ask()
        const stands = detection.ok ? undefined : known()
        const list = detection.ok || stands === undefined ? listFrom(detection) : { ...stands, why: detection.failure }
        if (started === generation) {
          made = { list, at: deps.now(), asked: detection.ok }
          latest = list
          if (detection.ok) deps.kept.setModels(detection.models)
        }
        return list
      })().finally(() => { if (asking === run) asking = undefined })
      asking = run
      return await run
    },
    known,
    held: () => latest,
    forget: () => {
      generation += 1
      made = undefined
      asking = undefined
    }
  }
}
