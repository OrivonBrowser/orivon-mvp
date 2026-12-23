// What each integration last said a bug report states of it (`orivonIntegration.report`), kept while the browser runs, also while its host
// sleeps, until the integration is removed. It tells no site anything and changes nothing the browser does. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import { onlyCounts, statementOf } from '../../integrations/report-facts.js'
import type { Statement } from '../../integrations/report-facts.js'
import { createHostConsoleLimit } from './host-console.js'

/** One integration's statement, under the number the report page names it by for the whole run. */
export interface KeptStatement extends Statement {
  readonly id: string
  readonly principal: Principal
}

export interface ReportFactStore {
  /** Replaces what `principal` said before. A statement that breaks a rule is dropped whole, the one before stays, and a line says so in the debugging log. Never throws. */
  report: (principal: Principal, facts: unknown, detail: unknown) => void
  all: () => readonly KeptStatement[]
  forget: (principal: Principal) => void
}

export interface ReportFactStoreDeps {
  readonly log: (message: string) => void
  readonly now?: () => number
  /** Whether the registry says `principal` is an AI agent, whose facts are held to numbers and switches (`onlyCounts`); left out, none is. */
  readonly isAgent?: (principal: Principal) => boolean
}

export function createReportFactStore (deps: ReportFactStoreDeps): ReportFactStore {
  const kept = new Map<Principal, KeptStatement>()
  const ids = new Map<Principal, string>()
  /** One allowance of lines for each integration, as its failed calls have. */
  const says = new Map<Principal, (message: string) => void>()
  let next = 1

  const sayFor = (principal: Principal): ((message: string) => void) => {
    let say = says.get(principal)
    if (say === undefined) {
      const write = createHostConsoleLimit((text) => { deps.log(text) }, deps.now ?? Date.now, { leftOut: `more lines about the report facts of ${principal} are left out until the minute ends` })
      say = (message) => { write(message, 'warn') }
      says.set(principal, say)
    }
    return say
  }

  return {
    report (principal, facts, detail) {
      const statement = statementOf(facts, detail)
      if (statement === undefined) {
        sayFor(principal)(`[integration-host] ${principal}: report facts were dropped: at most 128 facts with lower-case keys and a number, switch or plain word each, and a detail of at most 4096 bytes of plain text`)
        return
      }
      if (deps.isAgent?.(principal) === true && !onlyCounts(statement.facts)) {
        sayFor(principal)(`[integration-host] ${principal}: report facts were dropped: an AI agent's are numbers and switches, under names of short words and numbers`)
        return
      }
      let id = ids.get(principal)
      if (id === undefined) {
        id = String(next++)
        ids.set(principal, id)
      }
      kept.set(principal, { id, principal, ...statement })
    },
    all: () => [...kept.values()],
    forget (principal) {
      kept.delete(principal)
      says.delete(principal)
    }
  }
}
