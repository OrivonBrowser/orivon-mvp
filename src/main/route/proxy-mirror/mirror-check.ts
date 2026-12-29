// How a candidate config is judged against Chromium's own answer, and what the log says when the two differ. A question to a session is
// bounded; a check made after the mirror stopped answers nothing. A difference is written as words, one line for each check that found
// one: the answers of both sessions for every address asked, a proxy named by its kind and never by its address, since the log and the
// report carry fixed words and no address of the computer's setting. Electron-free over the calls it is handed.

import type { SystemProxyConfig } from '../system-follow.js'
import { withinAwake } from '../within.js'
import { ADDRESS_CANARIES, BASE_CANARIES } from './canaries.js'
import type { ProxyMirrorDeps, Verdict } from './mirror-types.js'
import type { SettingsSourceName } from './settings-source.js'

/** How long one question to a session, or one set of the check session, may take. */
export const CALL_MS = 5_000

/** Which candidate was checked: Orivon's composed script, or the plain copy of the system's settings. */
export type Candidate = 'composed' | 'copied'

/** What a check was of, for the line that says it differed. `mode` is what the settings read as. */
export interface CheckOf {
  readonly mode: string
  readonly candidate: Candidate
}

type Question = (url: string) => Promise<string>
type Pair = readonly [url: string, system: string | undefined, check: string | undefined]

interface Difference extends CheckOf {
  /** Whether it was the second check of its decision, made after a fresh read. */
  readonly second: boolean
  readonly pairs: readonly Pair[]
}

/** The addresses the check asks that name no host of the computer's own: the rest are made from its exceptions and are not named. */
const FIXED_CANARIES: ReadonlySet<string> = new Set([...BASE_CANARIES, ...ADDRESS_CANARIES])
const THIS_COMPUTER = /^(?:127\.|localhost|\[::1\])/i

/** An answer as the log says it: `DIRECT`, or each proxy by its kind (`this computer` for a listener on it), and never an address. */
export function answerWords (answer: string | undefined): string {
  if (answer === undefined) return 'no answer'
  const words = answer.split(';').map((entry) => entry.trim()).filter((entry) => entry !== '').map((entry) => {
    const [kind = '', address = ''] = entry.split(/\s+/)
    const word = /^[A-Za-z0-9]{1,8}$/.test(kind) ? kind.toUpperCase() : 'other'
    return word === 'DIRECT' || address === '' ? word : THIS_COMPUTER.test(address) ? `${word} (this computer)` : word
  })
  return words.length === 0 ? 'empty' : words.join(' then ')
}

/** Each address asked with both answers; an address made from the system's exceptions is numbered, never named. */
function pairsWords (pairs: readonly Pair[]): string {
  let exceptions = 0
  return pairs.map(([url, system, check]) => {
    const label = FIXED_CANARIES.has(url) ? url : `exception address ${String(exceptions += 1)}`
    const [said, got] = [answerWords(system), answerWords(check)]
    const differs = system !== undefined && check !== undefined && system !== check
    return `${label}: system ${said}, check ${got}${differs ? (said === got ? ' (the addresses differ)' : ' (differs)') : ''}`
  }).join('; ')
}

export interface MirrorChecker {
  /** Asks `question` about `url`, bounded; undefined when it gave no answer. */
  readonly ask: (question: Question, url: string) => Promise<string | undefined>
  /** Sets the check session to `config` and asks it and Chromium's own session about each of `urls`. A real difference outweighs a question that got no answer. */
  readonly check: (config: SystemProxyConfig, urls: readonly string[], of: CheckOf) => Promise<Verdict>
  /** A decision begins: the differences of the last one are forgotten, and the next check is its first. */
  readonly begin: () => void
  /** The settings were read again for a second check of the same decision. */
  readonly rechecking: () => void
  /** The decision ended: says each check of it that differed, unless it says exactly what the last decision said. */
  readonly report: () => void
}

export interface MirrorCheckerDeps {
  readonly source: SettingsSourceName
  readonly systemAnswer: Question
  readonly check: ProxyMirrorDeps['check']
  readonly stopped: () => boolean
  readonly log: (line: string) => void
}

export function createMirrorChecker (deps: MirrorCheckerDeps): MirrorChecker {
  let differences: Difference[] = []
  let second = false
  let said = ''

  const ask = async (question: Question, url: string): Promise<string | undefined> => {
    try {
      return (await withinAwake(question(url), CALL_MS, 'a session did not answer')).trim()
    } catch {
      return undefined
    }
  }

  async function check (config: SystemProxyConfig, urls: readonly string[], of: CheckOf): Promise<Verdict> {
    if (deps.stopped()) return 'unanswered'
    try {
      await withinAwake(deps.check.set(config), CALL_MS, 'the check session was not set')
    } catch {
      return 'unanswered'
    }
    const pairs = await Promise.all(urls.map(async (url): Promise<Pair> => [url, ...await Promise.all([ask(deps.systemAnswer, url), ask(deps.check.answer, url)])]))
    if (pairs.some(([, system, copy]) => system !== undefined && copy !== undefined && system !== copy)) {
      differences.push({ ...of, second, pairs })
      return 'differs'
    }
    return pairs.some(([, system, copy]) => system === undefined || copy === undefined) ? 'unanswered' : 'agrees'
  }

  function wordsOf (difference: Difference): string {
    const which = difference.second ? 'second check, after a fresh read' : second ? 'first check, a second follows' : 'first check, no second'
    return `[route] check differs (${deps.source}, ${difference.mode}, ${difference.candidate === 'composed' ? 'composed script' : 'plain copy'}, ${which}): ${pairsWords(difference.pairs)}`
  }

  return {
    ask,
    check,
    begin: () => { differences = []; second = false },
    rechecking: () => { second = true },
    report: () => {
      const lines = differences.map(wordsOf)
      const text = lines.join('\n')
      if (text !== said) for (const line of lines) deps.log(line)
      said = text
    }
  }
}
