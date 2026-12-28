// The rules for what an integration says of how it stands (`orivonIntegration.condition`) and for the error it declines a call with
// (`orivonIntegration.refusal`), shared by the host's preload, the protocol that carries them and the browser that keeps them. Pure.
import { lineOf } from '../protocols/resolution/progress.js'

/** The name of a matter an integration reports: a lower-case letter, then lower-case letters, digits and hyphens, at most 32 characters. */
export const CONDITION_ID = /^[a-z][a-z0-9-]{0,31}$/
/** The longest a report's words are shown, in characters; a longer text is cut with an ellipsis. */
export const MAX_CONDITION_WORDS = 80
/** The matters one integration may hold reports under at once; a report under another is dropped until one is cleared or forgotten. */
export const MAX_CONDITION_IDS = 4
/** The longest id a message may carry. No id is longer than 32 characters, so a longer text is cut here to keep a huge string from crossing, and still breaks the rule for an id. */
export const MAX_CONDITION_ID_CHARS = 64

export const isConditionId = (id: unknown): id is string => typeof id === 'string' && CONDITION_ID.test(id)

/** The words of a report as a person is shown them: one line of plain text of at most 80 characters (the rule of every text a provider gives), or undefined when there is none. */
export const conditionWordsOf = (text: unknown): string | undefined => lineOf(text, MAX_CONDITION_WORDS)

/** Whether `text` is the words of a report as `conditionWordsOf` leaves them: what the browser accepts from a host, which cleaned them already. */
export const isConditionWords = (text: unknown): text is string => typeof text === 'string' && conditionWordsOf(text) === text

const DECLINED = Symbol('integration declined')

/** Marks the error a function of an integration threw to decline the call on purpose (`orivonIntegration.refusal`): the asker reads `invalid` and the router's walk ends. */
export function declined<T extends Error> (error: T): T {
  Object.defineProperty(error, DECLINED, { value: true })
  return error
}

const LIMITED = Symbol('integration reached a limit')

/** Marks the error a function of an integration threw to say the call reached a bound it keeps for its asker (`orivonIntegration.limit`): the asker reads `limit` and the router's walk ends. */
export function limited<T extends Error> (error: T): T {
  Object.defineProperty(error, LIMITED, { value: true })
  return error
}

const UNSENT = Symbol('integration sent and kept nothing')

/** Marks the error a function of an integration threw to say its write sent nothing and kept nothing (`orivonIntegration.unsent`): the asker reads `unavailable`, with the walk ended for a function that writes (`endedUnsent`) and going on for one that reads. */
export function unsentWrite<T extends Error> (error: T): T {
  Object.defineProperty(error, UNSENT, { value: true })
  return error
}

/** Whether `error` ended a call because the integration said its write sent and kept nothing (`unsentWrite`), as opposed to any other failure of its function. */
export const isUnsentWrite = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[UNSENT] === true

/** Whether `error` ended a call because the integration said it reached a limit (`limited`), as opposed to any other failure of its function, a nested call's `limit` included. */
export const isLimited = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[LIMITED] === true

/** Whether `error` is the end of a call an integration declined (`declined`), as opposed to any other failure of its function. */
export const isDeclined = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[DECLINED] === true
