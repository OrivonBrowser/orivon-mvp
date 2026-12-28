// `orivon.use`'s re-ask of a code at its use, over the running browser: a page whose document came over plain HTTP is asked, before it gets a handle to a
// group the person gave while the site's files were checked, the question the load of a server's files asks (`../verifier/unchecked-source.ts`). The
// broker only holds the frame to one question (`../../broker/transport/dispatch/use.ts`); what counts as plain HTTP, and which groups are held, are
// handed in. Published as `ctx.heldUse` by `./code-grant-subsystem.ts`.
import { fail } from '../../broker/errors.js'
import type { HeldUse } from '../../broker/use-contracts.js'
import { codeOfKey, usedByExcept } from '../verifier/held-code-grants.js'
import type { UncheckedSource } from '../verifier/unchecked-source.js'
import { tabIdOf } from './ask-caller.js'
import type { DialogCaller } from './request-grant.js'

export interface HeldUseDeps {
  /** Where a question from `caller` is drawn: its own tab, the site's tab for a page nobody sees, or undefined when there is none (`./hidden-page-wiring.ts`). */
  readonly inTab: (origin: string, caller: DialogCaller) => DialogCaller | undefined
  /** Whether the document the tab shows at `origin`, or one another tab of its session shows there, came over plain HTTP (`../verifier/loaded-under-origin.ts`). */
  readonly onPlainHttp: (origin: string, tab: number | undefined) => boolean
  /** The hold, once the browser has started it. */
  readonly source: () => Pick<UncheckedSource, 'heldAtUse' | 'askAtUse'> | undefined
  /** Whether the person switched off the standard that defines `code`: such a grant serves nothing, so it is never asked about (`../standards/standard-switch.ts`). Omitted, none is off: a test's. */
  readonly off?: (code: string) => boolean
}

export function createHeldUse ({ inTab, onPlainHttp, source, off }: HeldUseDeps): HeldUse {
  /** The groups this use would ask about: those the request names and the person did not just answer, less any of a standard that is off. */
  const asked = (codes: readonly string[], groups: readonly string[] | undefined, justGranted: Parameters<typeof usedByExcept>[2]): ((key: string) => boolean) => {
    const used = usedByExcept(codes, groups, justGranted)
    return (key) => {
      const code = codeOfKey(key)
      return used(key) && (off === undefined || code === undefined || !off(code))
    }
  }
  return {
    needed (origin, caller, codes, groups, justGranted = []) {
      // A page nobody sees is read by the site's tab, which is where its question would be drawn.
      const where = inTab(origin, caller) ?? caller
      return onPlainHttp(origin, tabIdOf(where)) && (source()?.heldAtUse(origin, asked(codes, groups, justGranted)).length ?? 0) > 0
    },

    async ask (origin, codes, groups, caller, abandoned, justGranted = []) {
      const where = inTab(origin, caller)
      if (where === undefined) throw fail('closed', 'no tab of this site is open to ask in')
      const hold = source()
      if (hold === undefined) return { refused: false, takenBack: [] }
      const answer = await hold.askAtUse(origin, where, asked(codes, groups, justGranted), abandoned)
      if (answer.outcome === 'withdrawn') throw fail('closed', 'the question was withdrawn')
      return { refused: answer.outcome === 'refused', takenBack: [...new Set(answer.dropped.flatMap((row) => codeOfKey(row.key) ?? []))] }
    }
  }
}
