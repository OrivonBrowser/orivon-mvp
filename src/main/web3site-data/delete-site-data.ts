// Deleting a site's data as an ordered list of named steps, behind a list of refusals checked before any step. See README.md.
// A step that fails is logged and the others still run: a half-deleted site must not be left half-served.

export interface DeleteStep {
  /** What a person is told when this step failed, in words that follow "could not delete everything:". */
  readonly name: string
  readonly run: (origin: string) => Promise<void> | void
}

/** The step that forgets where the person chose the site loads from; `forget` is the store's own. */
export function loadChoicesStep (forget: (origin: string) => void): DeleteStep {
  return { name: 'choice of where it loads from', run: forget }
}

/** The step that forgets the broad grants the person let the site keep when it loads from a server; `forget` is the store's own. A step apart from the choice, so a failure of either is named. */
export function confirmedGrantsStep (forget: (origin: string) => void): DeleteStep {
  return { name: 'permissions confirmed for loading from its server', run: forget }
}

/** The reason to keep a site's data, in words a person reads after "Orivon did not delete anything:", or null to let the delete go on. */
export type DeleteRefusal = (origin: string) => Promise<string | null> | string | null

export interface DeletePlan {
  readonly refusals: readonly DeleteRefusal[]
  readonly steps: readonly DeleteStep[]
}

export type DeleteReport =
  | { readonly ok: true, readonly failed: readonly [] }
  | { readonly ok: false, readonly failed: readonly string[], readonly refused?: string }

/** Runs the plan on `origin`: the first refusal stops everything, else every step runs in order. */
export async function deleteSiteData (plan: DeletePlan, origin: string): Promise<DeleteReport> {
  for (const refusal of plan.refusals) {
    const reason = await refusal(origin)
    if (reason !== null) return { ok: false, failed: [], refused: reason }
  }
  const failed: string[] = []
  for (const step of plan.steps) {
    try {
      await step.run(origin)
    } catch (error) {
      failed.push(step.name)
      console.error(`[web3site-data] could not delete a site's ${step.name}:`, error)
    }
  }
  return failed.length === 0 ? { ok: true, failed: [] } : { ok: false, failed }
}
