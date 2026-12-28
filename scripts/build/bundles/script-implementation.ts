// Runs the script of a hidden page offline, with an `orivonIntegration` that records what the page
// provides and makes the coded errors a function throws, and answers a call of it the way a call that reads nothing is answered: the context it is given has no code it may use and says
// nothing to a loading screen. Only the build's own output is run here, never a site's.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../src/contracts/index.js'

const OFFLINE_CONTEXT = (): IntegrationCallContext => ({
  depth: 1,
  deadlineAt: Date.now() + 30_000,
  signal: new AbortController().signal,
  use: (() => { throw new Error('this call may use no code') }) as unknown as IntegrationCallContext['use'],
  progress: () => {},
  prove: () => {}
})

export interface ScriptImplementation {
  /** Calls `fn` of the implementation the script provided for the code, with the arguments a vector gives. */
  readonly call: (fn: string, args: readonly unknown[]) => Promise<unknown>
}

export function scriptImplementation (script: string, code: string): ScriptImplementation {
  const provided = new Map<string, IntegrationImplementation>()
  // The errors a function throws to be answered as a refusal, a limit or unavailable: coded as the browser reads them, with their words as the message.
  const coded = (code: string) => (words?: unknown): Error => Object.assign(new Error(typeof words === 'string' ? words : code), { code })
  const orivonIntegration = {
    version: 0,
    provide: (provides: string, implementation: IntegrationImplementation) => { provided.set(provides, implementation) },
    refusal: coded('invalid'),
    limit: coded('limit'),
    unavailable: coded('unavailable'),
    unsent: coded('unavailable'),
    onForget: () => {}
  }
  // A hidden page's script finds its surface on `window`, a Worker's on `self`.
  new Function('window', 'self', script)({ orivonIntegration }, { orivonIntegration })
  const implementation = provided.get(code)
  if (implementation === undefined) throw new Error(`the page script provides no ${code}`)
  return {
    call: async (fn, args) => {
      const run = (implementation as Record<string, unknown>)[fn]
      if (typeof run !== 'function') throw new Error(`the page script's ${code} has no ${fn}`)
      return await (run as (...given: unknown[]) => Promise<unknown>)(OFFLINE_CONTEXT(), ...args)
    }
  }
}
