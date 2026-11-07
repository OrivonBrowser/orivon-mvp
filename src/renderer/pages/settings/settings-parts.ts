// The state a feature's Settings section keeps beyond the settings themselves:
// what it loaded from main and what main pushed since. A feature adds one
// `SettingsPartDef` here, one per line in name order, and reads its part with
// `state.part(name)` from its rows.
import type { OrivonInternal } from '../shared/bridge.js'
import { GraphicsPart } from './graphics-part.js'
import { NewTabPart } from './new-tab-part.js'
import { OsPart } from './os-part.js'
import { PasswordsPart } from './passwords/passwords-part.js'
import { PinningPart } from './pinning-part.js'
import { RoutePart } from './route-part.js'
import { SiteDataPart } from './site-data/site-data-part.js'
import { SitesPart } from './sites/sites-part.js'
import { SwarmOwnNodePart } from './swarm-own-node-part.js'
import { SwarmStoragePart } from './swarm-storage-part.js'
import { Web3sitesPart } from './web3sites/web3sites-part.js'

export interface SettingsPart {
  /** Runs once, after the settings themselves are loaded. */
  load?: () => Promise<void>
  /** An event main pushed: true when this part took it, so no other part sees it. */
  handle?: (topic: string, payload: unknown) => boolean
}

export interface SettingsPartDef<P extends SettingsPart = SettingsPart> {
  readonly name: string
  /** `notify` redraws the page: call it when the part's state changed. `show` takes the page to `rest` of a section, as a link inside Settings does. */
  create: (bridge: OrivonInternal, notify: () => void, show: (section: string, rest: string) => void) => P
}

export const SETTINGS_PARTS: readonly SettingsPartDef[] = [
  { name: 'graphics', create: (bridge, notify) => new GraphicsPart(bridge, notify) },
  { name: 'newTab', create: (bridge, notify) => new NewTabPart(bridge, notify) },
  { name: 'os', create: (bridge, notify) => new OsPart(bridge, notify) },
  { name: 'passwords', create: (bridge, notify) => new PasswordsPart(bridge, notify) },
  { name: 'pinning', create: (bridge, notify) => new PinningPart(bridge, notify) },
  { name: 'route', create: (bridge, notify) => new RoutePart(bridge, notify) },
  { name: 'siteData', create: (bridge, notify) => new SiteDataPart(bridge, notify) },
  { name: 'sites', create: (bridge, notify) => new SitesPart(bridge, notify) },
  { name: 'swarmOwnNode', create: (bridge, notify) => new SwarmOwnNodePart(bridge, notify) },
  { name: 'swarmStorage', create: (bridge, notify) => new SwarmStoragePart(bridge, notify) },
  { name: 'web3sites', create: (bridge, notify, show) => new Web3sitesPart(bridge, notify, show) }
]
