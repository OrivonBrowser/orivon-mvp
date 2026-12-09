// Puts the question a call of a "confirm each call" group raises into this process: the check before publishing, the question panel in the tab the call came from and the
// book the person's yes is kept in. Called once by `install-standards.ts`. Tied to Electron through the question panel (`../../publish-scan/ask-in-tab.ts`).
import type { AnsweredByMode } from '../../../standards/agent-modes.js'
import { parsePrincipal } from '../../../broker/policy/principal.js'
import type { YesBook } from '../../announce/yes-book.js'
import { askInTab } from '../../publish-scan/ask-in-tab.js'
import { checkBeforePublish, checkPublishedSource } from '../../publish-scan/check-before-publish.js'
import type { SubsystemContext } from '../../registry.js'
import type { StandardsService } from '../standards-service.js'
import { createConfirmGate } from './confirm-gate.js'

export interface ConfirmEachCallInputs {
  /** The book of yes answers the announcer keeps, so that a Delete of a site and a clear of cached data empty these answers with the others. */
  readonly yes: Pick<YesBook, 'has' | 'remember'>
  /** Whether the person's mode answers the sheet for an AI agent (Auto does). */
  readonly answeredByMode?: AnsweredByMode | undefined
  /** How many times a partition of a principal has been retired, which a Delete of its site does: what the person said yes to before that is asked again. */
  readonly retirementsOf?: ((principal: string) => number) | undefined
}

export function installConfirmEachCall (ctx: SubsystemContext, standards: StandardsService, { yes, answeredByMode, retirementsOf }: ConfirmEachCallInputs): void {
  const gate = createConfirmGate({
    yes,
    check: checkBeforePublish,
    checkSource: checkPublishedSource,
    ask: askInTab,
    // The header names a site; an integration that makes the call for itself is named by what it is installed as.
    originOf: (principal) => {
      const parsed = parsePrincipal(principal)
      return parsed?.kind === 'site' ? parsed.origin : undefined
    },
    integrationNamed: (principal) => ctx.integrations?.entries().find((entry) => entry.principal === principal)?.name,
    ...(answeredByMode !== undefined && { answeredByMode }),
    ...(retirementsOf !== undefined && { retirementsOf }),
    say: (line) => { console.warn(line) }
  })
  standards.confirmEachCallFrom(() => gate)
}
