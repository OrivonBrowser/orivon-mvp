// The noting of the addresses of the servers the person named for Gnosis Chain, and of the Ethereum addresses an earlier version kept in the settings until the
// Ethereum package carries them, for the log and report scrub. Which servers are asked is the Helios package's.

import type { SettingsStore } from '../settings/settings-store.js'
import { effectiveEthServers, effectiveGnosisServers, noteEthSecrets } from './eth-servers.js'

export interface ChainServers {
  /** Tells `note` the addresses of the person's own servers: called now and at each change of their settings, so a key in one is never printed. The Ethereum ones are the earlier settings the package has not carried yet. */
  readonly noteEthServers: () => void
  readonly noteGnosisServers: () => void
}

/** The secrets of both chains' servers in `settings` are noted once here, before anything is printed. */
export function chainServers (settings: Pick<SettingsStore, 'get'>, note: (secret: string, shown: string) => void): ChainServers {
  const noteEthServers = (): void => { noteEthSecrets(effectiveEthServers({ choice: 'custom', rpcs: settings.get('web3.ethRpcs'), beacon: settings.get('web3.ethBeacon') }), note) }
  const noteGnosisServers = (): void => { noteEthSecrets(effectiveGnosisServers({ choice: 'custom', rpcs: settings.get('web3.gnosisRpcs'), beacon: settings.get('web3.gnosisBeacon') }), note) }
  noteEthServers()
  noteGnosisServers()
  return { noteEthServers, noteGnosisServers }
}
