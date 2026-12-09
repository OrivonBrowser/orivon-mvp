// Lends each declaration's page what its packet's listing says it takes over from the profile, once (`carry-offer.ts` is the door): the Electron half, which opens a credential file
// with the system's secret store and seals a value for the page's principal with the browser's own `secrets`. The listing names the files and the secrets (`FileCarry`,
// `SecretCarry`); nothing here does. A private session moves nothing and keeps nothing of it. Tied to Electron through `safeStorage`.

import { join } from 'node:path'
import { safeStorage } from 'electron'
import type { Broker } from '../../broker/broker-contracts.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { PREINSTALLED_PACKETS } from '../../packages/preinstalled.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { noteSecret } from '../diagnostics/secret-scrub.js'
import { originOf } from '../integrations/install-entry-points.js'
import { devPasswordStorage } from '../passwords/dev-password-storage.js'
import { isFileCarry, isSecretCarry } from '../shipped-bundle/packet.js'
import type { FileCarry, PacketListing, SecretCarry } from '../shipped-bundle/packet.js'
import { createCredentialVault } from '../standards/model-providers/credential-vault.js'
import { CARRY_AREA, HELD_WORDS, NOT_MOVED_WORDS, NotReady, WAITING_WORDS, carryOffer, isProfilePath, secretParts, stateFileOf } from './carry-offer.js'
import { lendHostOffer } from './host-offer-hook.js'

export interface CarryInputs {
  /** The profile's folder; without it nothing is moved. */
  readonly folder: string | undefined
  readonly isPrivate: boolean
  /** The broker, read at each use: it is published after the subsystems that lend the offer start. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
  /** The packets whose listings name what is carried; the build's own list unless a test gives others. */
  readonly packets?: readonly PacketListing[]
}

/** The carries of one move: the files and secrets that go to one declaration and share a state file. */
interface Move {
  readonly to: string
  readonly state: string
  readonly files: FileCarry[]
  readonly secrets: SecretCarry[]
}

/** The moves of `packet`, by declaration and state file. A carry that names a path, a state file or a vault the door would refuse is left out: it carries nothing. */
function movesOf (packet: PacketListing): readonly Move[] {
  const by = new Map<string, Move>()
  const slot = (to: string, named: string | undefined): Move => {
    const state = named !== undefined && isProfilePath(named) ? named : stateFileOf(to)
    const key = `${to}\0${state}`
    const held = by.get(key) ?? { to, state, files: [], secrets: [] }
    by.set(key, held)
    return held
  }
  for (const carry of packet.carries ?? []) {
    if (isFileCarry(carry) && isProfilePath(carry.file)) slot(carry.to, carry.state).files.push(carry)
    else if (isSecretCarry(carry) && secretParts(carry.secret) !== undefined) slot(carry.to, carry.state).secrets.push(carry)
  }
  return [...by.values()]
}

export function lendCarries ({ folder, isPrivate, broker, packets = PREINSTALLED_PACKETS }: CarryInputs): void {
  if (isPrivate || folder === undefined) return
  for (const packet of packets) {
    let origin: string
    try {
      origin = originOf(packet)
    } catch {
      // An address no site can have is refused where the packet is tried; it carries nothing.
      continue
    }
    for (const { to, state, files, secrets: sealed } of movesOf(packet)) {
      const principal = integrationPrincipal(origin, to)
      if (principal === null) continue
      const secrets = (): Broker['secrets'] => {
        const live = broker()
        if (live === undefined) throw new NotReady()
        return live.secrets
      }
      lendHostOffer(principal, carryOffer({
        folder,
        files: files.map((carry) => carry.file),
        secrets: sealed.map(({ secret, encoding }) => ({ secret, ...(encoding === undefined ? {} : { encoding }) })),
        state,
        vault: (file) => createCredentialVault({ path: join(folder, file), storage: devPasswordStorage() ?? safeStorage }),
        seal: async (plain) => await secrets().encrypt(principal, plain),
        open: async (cipher) => await secrets().decrypt(principal, cipher),
        note: (secret) => { noteSecret(secret) },
        say: (line) => { console.log(line) },
        refuse: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: NOT_MOVED_WORDS }) },
        held: (why) => { noteProblem({ area: CARRY_AREA, code: why, summary: HELD_WORDS }) },
        waiting: () => { noteProblem({ area: CARRY_AREA, code: 'waiting', summary: WAITING_WORDS }) }
      }))
    }
  }
}
