// The standard codes an extension asks for in its manifest (`orivon.codes`), as main handles them: the rows the install question
// shows, the grant recorded when the person agrees to that question, and the grants and the files kept in the IPFS node forgotten when the extension is removed. The
// extension's principal is `chrome-extension://<id>` (`../../broker/policy/principal.ts`); its grants live in the broker's code-grant
// ledger beside every site's and integration's, marked as asked at install. Nothing asks the person later, on the extension's page.

import type { Broker } from '../../broker/broker-contracts.js'
import type { ExtensionUseRow } from '../../broker/policy/extension-install-description.js'
import { extensionPrincipal } from '../../broker/policy/principal.js'
import { providerDetail } from '../consent/code-grant-words.js'
import type { FactsOf } from '../consent/code-grant-words.js'
import { UNDESCRIBED_CODE_RISK } from '../../standards/risk-table.js'

/** A principal no extension has, to read the plan of a code for words before the extension's id is known. */
const WORDING_PRINCIPAL = `chrome-extension://${'a'.repeat(32)}`

export interface ExtensionCodeGrants {
  /** One row per group of each code a page may use, for the install question: what it is called, who answers it, how risky it is; a code this browser does not define has a row saying so. */
  rowsFor (codes: readonly string[]): readonly ExtensionUseRow[]
  /** Replaces what the extension `id` holds with the groups of `codes` the install question showed. When no question was drawn (`asked: false`, a silent update), only the codes that already held a group are kept, so a code defined since the last question grants nothing unseen. Never throws: a refused write is logged and the extension simply holds less. */
  record (id: string, codes: readonly string[], options?: { readonly asked: boolean }): void
  /** Everything the extension `id` holds, stored and in memory. Never throws. */
  forget (id: string): void
  /** Lets go of what the extension `id` kept in the IPFS node and names its partitions anew, so a reinstall under the same id finds none of it. Never rejects: a node that cannot be asked is logged. */
  forgetKept (id: string): Promise<void>
}

/** `factsOf` is read at each ask, so a provider the person added a moment ago is the one named; without it a row is worded by what its group lets the extension do. */
export function createExtensionCodeGrants (
  broker: () => Broker | undefined,
  factsOf: () => FactsOf | undefined = () => undefined,
  log: (message: string) => void = (message) => { console.warn(message) },
  forgetFiles?: (principal: string) => Promise<void>
): ExtensionCodeGrants {
  return {
    rowsFor (codes) {
      const held = broker()
      if (held === undefined || codes.length === 0) return []
      const facts = factsOf()
      return held.use.plan(WORDING_PRINCIPAL, codes).codes.flatMap((entry): ExtensionUseRow[] => {
        if (entry.groups.length === 0) {
          return [{ code: entry.code, words: `${entry.code}, a standard this browser does not describe`, detail: 'Nothing in this browser describes it yet.', risk: UNDESCRIBED_CODE_RISK }]
        }
        const found = facts?.(entry.code)
        return entry.groups.map((group) => found === undefined
          ? { code: entry.code, words: group.words, detail: '', risk: group.risk }
          : { code: entry.code, words: `${found.title} (${group.id})`, detail: providerDetail(found.answeredBy[group.id]), risk: group.risk })
      })
    },

    record (id, codes, options) {
      const principal = extensionPrincipal(id)
      const held = broker()
      if (principal === null || held === undefined) return
      try {
        const kept = options?.asked === false
          ? held.use.plan(principal, codes).codes.filter((row) => row.groups.some((group) => group.alreadyGranted)).map((row) => row.code)
          : codes
        held.use.forgetPrincipal(principal)
        if (kept.length === 0) return
        const plan = held.use.plan(principal, kept)
        held.use.grant(principal, plan, { decision: 'remembered', groups: plan.codes.map((row) => ({ code: row.code, groups: row.groups.map((group) => group.id) })) }, { askedAtInstall: true })
      } catch (error) {
        log(`[extensions] the standards ${id} asked for could not be recorded: ${String(error)}`)
      }
    },

    forget (id) {
      const principal = extensionPrincipal(id)
      const held = broker()
      if (principal === null || held === undefined) return
      try {
        held.use.forgetPrincipal(principal)
      } catch (error) {
        log(`[extensions] the standards ${id} held could not be removed: ${String(error)}`)
      }
    },

    async forgetKept (id) {
      const principal = extensionPrincipal(id)
      if (principal === null || forgetFiles === undefined) return
      try {
        await forgetFiles(principal)
      } catch (error) {
        log(`[extensions] what ${id} kept in the IPFS node may remain: ${String(error)}`)
      }
    }
  }
}
