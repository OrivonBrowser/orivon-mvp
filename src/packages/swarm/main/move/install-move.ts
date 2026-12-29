// Lends the node's page the earlier node's wallet and storage, while they are there (`previous-node.ts`): the Electron half, which opens the earlier password's credential file
// with the system's secret store and seals the password for the page's principal with the browser's own `secrets`. A private session moves nothing and keeps nothing of it.
// Tied to Electron through `safeStorage`.

import { join } from 'node:path'
import { safeStorage } from 'electron'
import type { Broker } from '../../../../broker/broker-contracts.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { noteProblem } from '../../../../main/diagnostics/problem-hook.js'
import { noteSecret } from '../../../../main/diagnostics/secret-scrub.js'
import { lendHostOffer } from '../../../../main/integration-host/host-offer-hook.js'
import { devPasswordStorage } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/keyring/credential-vault.js'
import { SWARM_NODE_ID } from '../../integration/declaration.js'
import { APART_WORDS, HELD_WORDS, NOT_MOVED_WORDS, NO_STORE_WORDS, NotReady, PREVIOUS_KEY_FILE, WAITING_WORDS, previousNodeOffer } from './previous-node.js'

export interface MoveInputs {
  /** The profile's folder; without it nothing is moved. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The origin the package's packet is installed under: the node page's principal is made of it. */
  readonly origin: string
  /** The broker, read at each use: it is published after the subsystems that lend the offer start. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
}

export function lendPreviousNode ({ folder, isPrivate, origin, broker }: MoveInputs): void {
  const principal = integrationPrincipal(origin, SWARM_NODE_ID)
  if (isPrivate || folder === undefined || principal === null) return
  const secrets = (): Broker['secrets'] => {
    const live = broker()
    if (live === undefined) throw new NotReady()
    return live.secrets
  }
  lendHostOffer(principal, previousNodeOffer({
    folder,
    vault: () => createCredentialVault({ path: join(folder, PREVIOUS_KEY_FILE), storage: devPasswordStorage() ?? safeStorage }),
    seal: async (plain) => await secrets().encrypt(principal, plain),
    open: async (sealed) => await secrets().decrypt(principal, sealed),
    note: (secret) => { noteSecret(secret) },
    say: (line) => { console.log(line) },
    refuse: (why) => { noteProblem({ area: 'swarm-node-move', code: why, summary: NOT_MOVED_WORDS }) },
    held: (why) => { noteProblem({ area: 'swarm-node-move', code: why, summary: HELD_WORDS }) },
    unsealed: () => { noteProblem({ area: 'swarm-node-move', code: 'no-secret-store', summary: NO_STORE_WORDS }) },
    apart: () => { noteProblem({ area: 'swarm-node-move', code: 'earlier-files-kept', summary: APART_WORDS }) },
    waiting: () => { noteProblem({ area: 'swarm-node-move', code: 'waiting', summary: WAITING_WORDS }) }
  }))
}
