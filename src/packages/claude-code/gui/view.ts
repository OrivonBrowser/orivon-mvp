// What the package's page says of a state: the sentence about the program and the choices offered. Pure, so it is read without a document.
import type { PageState } from '../integration/channel.js'

export interface Choice { readonly value: string, readonly label: string }

export function statusWords (state: PageState, now: number): string {
  if (state.check === null) return 'Checking'
  if (!state.check.ok) return state.check.words
  if (state.spentUntil !== null && state.spentUntil > now) return `Your Claude plan is used up. It is asked again in ${String(Math.max(1, Math.ceil((state.spentUntil - now) / 60_000)))} minutes.`
  return `Signed in with a Claude ${state.check.plan} plan. Claude Code ${state.check.version}.`
}

/** The models offered; the first choice is the program's own pick, stored as none. */
export function modelChoices (state: PageState): Choice[] {
  return [{ value: '', label: 'The program\'s default' }, ...state.models.filter((model) => model.id !== state.defaultId).map((model) => ({ value: model.id, label: model.name }))]
}

/** The efforts the model that will run takes; the first choice is the model's own. */
export function effortChoices (state: PageState): Choice[] {
  const runs = state.models.find((model) => model.id === (state.model ?? state.defaultId))
  return [{ value: '', label: 'The model\'s default' }, ...(runs?.effortLevels ?? []).map((level) => ({ value: level, label: level }))]
}
