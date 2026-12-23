// What one host's document has provided, for its channel (`./channel.ts`): the codes it provides, the groups it says it lacks, and the calls
// that wait for it to provide while the host is young. No Electron.
import { judgeLacking } from './channel-groups.js'
import type { ChannelDeps, InboundCall, IntegrationChannel } from './channel-types.js'
import type { FromIntegration } from '../../integrations/host-protocol.js'

export interface Provisions {
  /** The code that answers `fn` of the module `code` once the wait for it is over, or undefined when no code the document provided does. */
  readonly awaitProvided: (code: string, fn: string, request: InboundCall) => Promise<string | undefined>
  /** Whether the document provided every code its declaration names for the module `code`, so that no later `provide` can add a function of it. */
  readonly holdsCode: (code: string) => boolean
  /** Whether the host's connection has not settled yet. */
  readonly starting: () => boolean
  readonly provided: () => readonly string[]
  readonly leftOut: IntegrationChannel['leftOut']
  readonly onLacks: (message: Extract<FromIntegration, { type: 'lacks' }>) => void
  readonly onReady: (message: Extract<FromIntegration, { type: 'ready' }>) => void
  /** Ends every wait, to be read again: the channel closed. */
  readonly wakeAll: () => void
}

export function createProvisions (deps: ChannelDeps, now: () => number, opened: number, provideWaitMs: number, isClosed: () => boolean): Provisions {
  const { declared } = deps
  const waiters = new Set<() => void>()
  // Without a connection to wait on the host is young from the start; with one, calls wait until it settles and then for the window.
  let youngUntil = deps.connected === undefined ? opened + provideWaitMs : Infinity
  let provides: readonly string[] = []
  /** The codes the document has told this start what it lacks of, each with what the browser made of it: the functions of the groups it left out whole, or null for a code it refuses. */
  const verdicts = new Map<string, ReadonlySet<string> | null>()

  /** The declared code the document provided that answers `fn` of the module `code`, or undefined: a function of a group it left out is answered by no code. */
  const providedFor = (code: string, fn: string): string | undefined =>
    provides.find((candidate) => deps.moduleOf(candidate) === code && deps.functionsOf(candidate).includes(fn) && verdicts.get(candidate)?.has(fn) !== true)

  const holdsCode = (code: string): boolean => {
    const named = declared.provides.filter((candidate) => deps.moduleOf(candidate) === code)
    return named.length > 0 && named.every((candidate) => provides.includes(candidate))
  }

  /**
   * Waits for the document to provide the code, only while the host is young and the asker still wants the answer: a later call finds it provided or is refused. The wait ends at the call's
   * deadline, when the asker leaves, when the document provides, and when the host is gone; what ended it is read from the call by `notProvided`.
   */
  async function awaitHeld (code: string, request: Pick<InboundCall, 'deadlineAt' | 'signal'>): Promise<void> {
    const { deadlineAt, signal } = request
    while (!isClosed() && !signal.aborted && !holdsCode(code) && now() < Math.min(deadlineAt, youngUntil)) {
      const until = Math.min(deadlineAt, youngUntil)
      await new Promise<void>((resolve) => {
        const wake = (): void => { clearTimeout(timer); signal.removeEventListener('abort', wake); waiters.delete(wake); resolve() }
        const timer = setTimeout(wake, Math.min(until - now(), 2 ** 31 - 1))
        timer.unref?.()
        signal.addEventListener('abort', wake, { once: true })
        waiters.add(wake)
      })
    }
  }

  const wakeAll = (): void => { for (const wake of [...waiters]) wake() }
  deps.connected?.then(
    () => { youngUntil = now() + provideWaitMs; wakeAll() },
    () => { youngUntil = 0; wakeAll() }
  )

  return {
    async awaitProvided (code, fn, request) {
      await awaitHeld(code, request)
      return providedFor(code, fn)
    },
    holdsCode,
    starting: () => youngUntil === Infinity,
    provided: () => provides,
    /** The functions of `code` the document left out with their groups, once the wait for it to provide the code is over: none of them when it provided the code whole, or not at all. */
    async leftOut (code, request) {
      await awaitHeld(code, request)
      return new Set(provides.filter((candidate) => deps.moduleOf(candidate) === code).flatMap((candidate) => [...verdicts.get(candidate) ?? []]))
    },
    /** What the document lacks of a code it is about to provide: the groups it left out whole are the next provider's, and a code of which it gave part of a group is refused whole. */
    onLacks (message) {
      if (!declared.provides.includes(message.code) || provides.includes(message.code) || verdicts.has(message.code)) return
      // The page says it once for a code, and a page that keeps saying it, or alternates what it lacks, is not heard again: this start already told the browser.
      const judged = judgeLacking(deps.functionGroupsOf?.(message.code) ?? [deps.functionsOf(message.code)], message.missing)
      verdicts.set(message.code, judged.answered ? judged.left : null)
      if (!judged.answered) deps.lacks?.(message.code, message.missing)
    },
    onReady (message) {
      if (message.provides.some((code) => !declared.provides.includes(code))) deps.strike('it provides a code its declaration does not name')
      provides = declared.provides.filter((code) => message.provides.includes(code) && verdicts.get(code) !== null)
      for (const code of provides) deps.lacks?.(code, [])
      wakeAll()
    },
    wakeAll
  }
}
