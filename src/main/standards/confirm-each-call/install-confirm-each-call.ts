// Puts the question a call of a "confirm each call" group raises into this process: the question panel in the tab the call came from and the
// book the person's yes is kept in. Called once by `install-standards.ts`. Tied to Electron through the question panel (`../../publish-scan/ask-in-tab.ts`).
import type { AnsweredByMode } from '../../../standards/agent-modes.js'
import { parsePrincipal } from '../../../broker/policy/principal.js'
import { askInTab } from '../../publish-scan/ask-in-tab.js'
import type { SubsystemContext } from '../../registry.js'
import type { StandardsService } from '../standards-service.js'
import { setConfirmCallsReader } from '../../diagnostics/confirm-each-call-hook.js'
import { createConfirmCounts } from './confirm-counts.js'
import { createConfirmGate } from './confirm-gate.js'
import { YesBook } from './yes-book.js'

/** What tells the process that cached data was cleared: the verifier's `forget-events.ts`, handed in by `index.ts`. */
export interface ForgetNotices {
  /** Cached data was cleared. Returns the unsubscribe. */
  readonly onCleared: (listener: () => void) => () => void
}

export interface ConfirmEachCallInputs {
  /** Told when cached data was cleared: what the person said yes to is forgotten. */
  readonly forgets?: ForgetNotices | undefined
  /** Whether the person's mode answers the sheet for an AI agent (Auto does). */
  readonly answeredByMode?: AnsweredByMode | undefined
  /** Whether a principal is an AI agent. */
  readonly isAgent?: ((principal: string) => boolean) | undefined
  /** How many times a partition of a principal has been retired, which a Delete of its site does: what the person said yes to before that is asked again. */
  readonly retirementsOf?: ((principal: string) => number) | undefined
}

export function installConfirmEachCall (ctx: SubsystemContext, standards: StandardsService, { forgets, answeredByMode, isAgent, retirementsOf }: ConfirmEachCallInputs): void {
  // The book of the yes answers: a Delete of a site retires its partitions, which empties its answers (`retirementsOf`), and a clear of cached data empties them all.
  const yes = new YesBook()
  forgets?.onCleared(() => { yes.clear() })
  // How each call ended is counted for the report, by the standard's code and group: counts only, the report reads them through its hook.
  const counts = createConfirmCounts()
  setConfirmCallsReader(counts.read)
  const gate = createConfirmGate({
    yes,
    ask: askInTab,
    // The header names a site; an integration that makes the call for itself is named by what it is installed as.
    originOf: (principal) => {
      const parsed = parsePrincipal(principal)
      return parsed?.kind === 'site' ? parsed.origin : undefined
    },
    integrationNamed: (principal) => ctx.integrations?.entries().find((entry) => entry.principal === principal)?.name,
    ...(answeredByMode !== undefined && { answeredByMode }),
    ...(isAgent !== undefined && { isAgent }),
    ...(retirementsOf !== undefined && { retirementsOf }),
    say: (line) => { console.warn(line) },
    note: counts.note
  })
  standards.confirmEachCallFrom(() => gate)
}
