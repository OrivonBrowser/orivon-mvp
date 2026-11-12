// The servers the person chose for Ethereum and for Gnosis Chain, read from the settings each time they are asked, and the
// noting of their addresses for the log and report scrub. The decision of which servers are asked is eth-servers.ts's.

import type { SettingsStore } from '../settings/settings-store.js'
import { effectiveEthServers, effectiveGnosisServers, noteEthSecrets } from './eth-servers.js'
import type { EthServers } from './eth-servers.js'

export interface ChainServers {
  /** Ethereum's servers: by the saved choice, or by `choice` when a caller asks what a choice would be. */
  readonly ethServers: (choice?: 'orivon' | 'custom') => EthServers
  readonly gnosisServers: (choice?: 'orivon' | 'custom') => EthServers
  /** Tells `note` the addresses of the person's own servers: called now and at each change of their settings, so a key in one is never printed. */
  readonly noteEthServers: () => void
  readonly noteGnosisServers: () => void
}

/** Both chains' servers over `settings`; their secrets are noted once here, before anything is printed. */
export function chainServers (settings: Pick<SettingsStore, 'get'>, note: (secret: string, shown: string) => void): ChainServers {
  const ethServers = (choice = settings.get('web3.ethServers')): EthServers => effectiveEthServers({ choice, rpcs: settings.get('web3.ethRpcs'), beacon: settings.get('web3.ethBeacon') })
  const gnosisServers = (choice = settings.get('web3.gnosisServers')): EthServers => effectiveGnosisServers({ choice, rpcs: settings.get('web3.gnosisRpcs'), beacon: settings.get('web3.gnosisBeacon') })
  const noteEthServers = (): void => { noteEthSecrets(ethServers('custom'), note) }
  const noteGnosisServers = (): void => { noteEthSecrets(gnosisServers('custom'), note) }
  noteEthServers()
  noteGnosisServers()
  return { ethServers, gnosisServers, noteEthServers, noteGnosisServers }
}
