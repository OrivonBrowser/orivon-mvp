// The five settings the IPFS node starts by: how the verifier reads them, and what a change of each starts again. What a restart does to the
// node and the host is `node-setting-changes.ts`'s. No `electron` import: what the change reaches comes in.

import type { SettingsStore } from '../settings/settings-store.js'
import type { IpfsSetting } from './node-setting-changes.js'

/** The settings as `configureVerifier` reads them, each time the node starts: a change reaches the next start, and `followIpfsSettings` makes that start now. */
export function ipfsSettingReaders (settings: Pick<SettingsStore, 'get'>) {
  return {
    ipfsLookupService: (): boolean => settings.get('web3.ipfsLookupService'),
    ipfsPublishRelay: (): string => settings.get('web3.ipfsPublishRelay'),
    ipfsKeepAnnounced: (): boolean => settings.get('web3.ipfsKeepAnnounced'),
    ipfsKeepReadNames: (): boolean => settings.get('web3.ipfsKeepReadNames'),
    ipfsOpenPort: (): boolean => settings.get('web3.ipfsOpenPort')
  }
}

export interface IpfsSettingFollowers {
  /** What publishes from the node, told when a setting it publishes by changed; none while the standards do not exist. */
  readonly publishing: { readonly settingsChanged: () => void } | undefined
  /** The router's mapping of the port a published site is reached on. */
  readonly port: { readonly changed: () => void }
  /** The node and the host start again from the new choice (`node-setting-changes.ts`). */
  readonly changed: (setting: IpfsSetting) => void
}

/** What a change of each setting starts again, besides the node and the host: what publishes from the node, and the port mapped for it. */
const RESTARTS: ReadonlyMap<string, { readonly setting: IpfsSetting, readonly publishing: boolean, readonly port: boolean }> = new Map([
  ['web3.ipfsLookupService', { setting: 'lookupService', publishing: false, port: false }],
  ['web3.ipfsPublishRelay', { setting: 'relay', publishing: true, port: false }],
  ['web3.ipfsKeepAnnounced', { setting: 'announce', publishing: true, port: true }],
  ['web3.ipfsKeepReadNames', { setting: 'names', publishing: false, port: false }],
  ['web3.ipfsOpenPort', { setting: 'port', publishing: true, port: true }]
])

/** Applies a change of any of the five at once; a change of any other setting is none of its business. */
export function followIpfsSettings (settings: Pick<SettingsStore, 'onChange'>, on: IpfsSettingFollowers): void {
  settings.onChange(({ key }) => {
    const restarts = RESTARTS.get(key)
    if (restarts === undefined) return
    if (restarts.publishing) on.publishing?.settingsChanged()
    if (restarts.port) on.port.changed()
    on.changed(restarts.setting)
  })
}
