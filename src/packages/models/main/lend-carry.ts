// Lends the package's page the connections an earlier build kept (`./carry.ts` makes the offer): the browser seals each secret for the page's principal with its own `secrets` and
// drops the load order's rows of the connections that moved. A private session is never given this. Tied to Electron through the report's door.
import type { Broker } from '../../../broker/broker-contracts.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { noteProblem } from '../../../main/diagnostics/problem-hook.js'
import { noteSecret } from '../../../main/diagnostics/secret-scrub.js'
import { CARRY_AREA, NotReady } from '../../../main/integration-host/carry-offer.js'
import { lendHostOffer } from '../../../main/integration-host/host-offer-hook.js'
import { MODELS_DECLARATION_ID, MODELS_ORIGIN } from '../integration/declaration.js'
import { MODELS_NOT_MOVED_WORDS, modelCarryOffer } from './carry.js'
import type { ModelCarryDeps } from './carry.js'

export interface LendModelCarry extends Pick<ModelCarryDeps, 'folder' | 'vault' | 'chosen'> {
  /** Drops the rows of the moved connections; a grant that chose one now chooses `replacement`. */
  readonly retireRows: (rowIds: readonly string[], replacement: string) => void
  /** The broker, read at each use: it is published after the packages register. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
}

export function lendModelCarry ({ folder, vault, chosen, retireRows, broker }: LendModelCarry): void {
  const principal = integrationPrincipal(MODELS_ORIGIN, MODELS_DECLARATION_ID)
  if (principal === null) return
  const secrets = (): Broker['secrets'] => {
    const live = broker()
    if (live === undefined) throw new NotReady()
    return live.secrets
  }
  lendHostOffer(principal, modelCarryOffer({
    folder,
    vault,
    chosen,
    retire: (rowIds) => { retireRows(rowIds, `${MODELS_ORIGIN}#${MODELS_DECLARATION_ID}`) },
    seal: async (plain) => await secrets().encrypt(principal, plain),
    open: async (sealed) => await secrets().decrypt(principal, sealed),
    note: (secret) => { noteSecret(secret) },
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: MODELS_NOT_MOVED_WORDS }) }
  }))
}
