// The servers the person chose for Gnosis Chain, read from the settings each time they are asked, and the noting of their addresses, and of the
// Ethereum addresses an earlier version kept in the settings until the Ethereum package carries them, for the log and report scrub. The decision of
// which servers are asked is eth-servers.ts's.

import type { SettingsStore } from '../settings/settings-store.js'
import { effectiveEthServers, effectiveGnosisServers, noteEthSecrets } from './eth-servers.js'
import type { EthServers } from './eth-servers.js'

export interface ChainServers {
  /** Gnosis Chain's servers: by the saved choice, or by `choice` when a caller asks what a choice would be. */
  readonly gnosisServers: (choice?: 'orivon' | 'custom') => EthServers
  /** Tells `note` the addresses of the person's own servers: called now and at each change of their settings, so a key in one is never printed. The Ethereum ones are the earlier settings the package has not carried yet. */
  readonly noteEthServers: () => void
  readonly noteGnosisServers: () => void
}

/** Gnosis Chain's servers over `settings`; the secrets of both chains' are noted once here, before anything is printed. */
export function chainServers (settings: Pick<SettingsStore, 'get'>, note: (secret: string, shown: string) => void): ChainServers {
  const gnosisServers = (choice = settings.get('web3.gnosisServers')): EthServers => effectiveGnosisServers({ choice, rpcs: settings.get('web3.gnosisRpcs'), beacon: settings.get('web3.gnosisBeacon') })
  const noteEthServers = (): void => { noteEthSecrets(effectiveEthServers({ choice: 'custom', rpcs: settings.get('web3.ethRpcs'), beacon: settings.get('web3.ethBeacon') }), note) }
  const noteGnosisServers = (): void => { noteEthSecrets(gnosisServers('custom'), note) }
  noteEthServers()
  noteGnosisServers()
  return { gnosisServers, noteEthServers, noteGnosisServers }
}
