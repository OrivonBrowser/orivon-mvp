// What main sends of one thing an integration may do, for the row its own page and its package's page draw of it.
import type { GrantIconKind } from '../shared/grant-icons.js'

export interface DetailGrant {
  readonly id: string
  readonly words: string
  readonly detail?: string
  readonly icon: GrantIconKind
  readonly risk: number
  readonly optional: boolean
  readonly on: boolean
  /** It is gone and the person may give it back: the row has an Allow, which asks. */
  readonly allow?: true
}
