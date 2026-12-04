// How each node of the main process is doing, kept as the integrations' hosts are: three misses inside ten minutes make a node
// failing, and an answer clears them. One record for the process, read when a row's health is asked.

import { createStrikes, failingWords } from '../../integrations/strikes.js'
import type { Failing } from '../../integrations/strikes.js'

/** What a node tells of each call it answers. */
export interface NodeReport {
  /** The call was answered: clears the strikes of a node that did not answer. */
  readonly answered: () => void
  /** The call could not be answered. */
  readonly failed: () => void
}

export interface NodeConditions {
  /** The reporter of the node whose row is `rowId`. */
  readonly reporter: (rowId: string) => NodeReport
  /** Why the node is failing now, or undefined while it is not. */
  readonly failingOf: (rowId: string) => (Failing & { readonly reason: string }) | undefined
  readonly onChange: (listener: () => void) => () => void
}

export function createNodeConditions (now?: () => number): NodeConditions {
  const strikes = createStrikes(now === undefined ? {} : { now })
  return {
    reporter: (rowId) => ({
      answered: () => { strikes.clean(rowId) },
      failed: () => { strikes.record(rowId, 'deadline') }
    }),
    failingOf: (rowId) => {
      const failing = strikes.failing(rowId)
      return failing === undefined ? undefined : { ...failing, reason: failingWords(failing) }
    },
    onChange: (listener) => strikes.onChange(listener)
  }
}

/** The record of this process. */
export const nodeConditions: NodeConditions = createNodeConditions()
