// How each node of the main process is doing, kept as the integrations' hosts are: three misses inside ten minutes make a node
// failing, and an answer clears them. The exception is a read of the vaults on which the operators differ: its strikes are kept
// apart, and only a read in which they agree clears them. One record for the process, read when a row's health is asked.

import { createStrikes, failingWords } from '../../integrations/strikes.js'
import type { Failing } from '../../integrations/strikes.js'

/** What a node tells of each call it answers. The first two are all most nodes have to say. */
export interface NodeReport {
  /** The call was answered: clears the strikes of a node that did not answer. */
  readonly answered: () => void
  /** The call could not be answered. */
  readonly failed: () => void
  /** The operators of a node named different vaults for a chain the build pays. Counted apart from the rest, so an answer to a quote does not clear it. */
  readonly differed: () => void
  /** The operators agreed on the vaults: clears both kinds of strike. */
  readonly agreed: () => void
}

export interface NodeConditions {
  /** The reporter of the node whose row is `rowId`. */
  readonly reporter: (rowId: string) => NodeReport
  /** Why the node is failing now, or undefined while it is not. */
  readonly failingOf: (rowId: string) => (Failing & { readonly reason: string }) | undefined
  readonly onChange: (listener: () => void) => () => void
}

/** The record of a node's operators differing is kept under an id of its own, for only an agreed read of the vaults clears it. */
const vaultsOf = (rowId: string): string => `${rowId}#vaults`

export function createNodeConditions (now?: () => number): NodeConditions {
  const strikes = createStrikes(now === undefined ? {} : { now })
  return {
    reporter: (rowId) => ({
      answered: () => { strikes.clean(rowId) },
      failed: () => { strikes.record(rowId, 'deadline') },
      differed: () => { strikes.record(vaultsOf(rowId), 'disagreement') },
      agreed: () => { strikes.clean(rowId); strikes.clean(vaultsOf(rowId)) }
    }),
    failingOf: (rowId) => {
      const failing = strikes.failing(rowId) ?? strikes.failing(vaultsOf(rowId))
      return failing === undefined ? undefined : { ...failing, reason: failingWords(failing) }
    },
    onChange: (listener) => strikes.onChange(listener)
  }
}

/** The record of this process. */
export const nodeConditions: NodeConditions = createNodeConditions()
