// What the first-visit question says, as data: the header lines, one switch row per capability being decided, and the
// line about capabilities asked for together. Pure and I/O-free, like ./grant-prompt-render.ts, so it is tested against
// real manifests; ./install-consent-prompt.ts puts it to the person.
import type { CapabilityKind, Manifest } from '../../contracts/index.js'
import { homeLine, originHost } from '../../trust/home-line.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import { offerCapability } from './capability-row.js'
import { shownGrantRisk } from './grant-level.js'
import { extensionsOnSiteLine } from './grant-prompt-extensions.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import type { RiskLevel } from './risk-scale.js'

/** What the key popup says under its switches for a Web3site that asked for its capabilities together. */
export const TOGETHER_NOTE = 'This Web3site asked for these together; turning one off may break it.'

/** The line a first-visit question carries before its address when the site will be kept offline: what allowing anything also does. A grant that fetches nothing (a loopback origin) leaves it out. */
export const KEEP_OFFLINE_LINE = 'If you allow anything, Orivon keeps it offline: its checked files stay on this computer.'

export interface InstallPanelRow {
  readonly capability: CapabilityKind
  readonly warning: boolean
  /** The level the row is shown at, from the risk table for what it would grant, after any softening. */
  readonly risk: RiskLevel
  /** `risk` is lower than the table says because the site's score allows it: the row says so instead of explaining. */
  readonly softened: boolean
  readonly message: string
  /** What the grant reaches beyond the headline: shown under the row, as the whole-set dialogs do. */
  readonly explanation: string | undefined
}

export interface InstallPanelContent {
  readonly warning: boolean
  readonly title: string
  readonly message: string
  /** The claimed name first and the address last (AR-03); the panel shows the address in its own header and drops the repeat. */
  readonly detail: string
  readonly rows: readonly InstallPanelRow[]
  /** Shown while a switch is off; absent for a Web3site that asked for its capabilities one by one. */
  readonly note: string | undefined
}

/** The capabilities the panel can show as a row. Only these may be asked about or refused: a "no" is recorded for what the person saw. */
export function offeredCapabilities (manifest: Manifest, capabilities: readonly CapabilityKind[]): readonly CapabilityKind[] {
  return capabilities.filter((capability) => offerCapability(manifest, capability) !== undefined)
}

export function describeInstallPanel (
  origin: string,
  manifest: Manifest,
  capabilities: readonly CapabilityKind[],
  level?: ScoreLevel,
  extensionsOnSite: readonly string[] = [],
  keptOffline = true
): InstallPanelContent {
  const rows: InstallPanelRow[] = []
  for (const capability of capabilities) {
    const offered = offerCapability(manifest, capability, level)
    if (offered === undefined) continue
    const { risk, softened } = shownGrantRisk(capability, offered.patterns, level)
    rows.push({ capability, warning: offered.warning, risk, softened, message: offered.message, explanation: offered.explanation })
  }
  const displayOrigin = formatOriginForDisplay(origin)
  const home = homeLine(originHost(origin), manifest.domain)
  const extensions = extensionsOnSiteLine(extensionsOnSite)
  return {
    warning: rows.some((row) => row.warning),
    title: displayOrigin,
    message: 'This Web3site wants to:',
    detail: [`Claims to be "${manifest.name}".`, ...(home === undefined ? [] : [home]), ...(extensions === undefined ? [] : [extensions]), ...(keptOffline ? [KEEP_OFFLINE_LINE] : []), displayOrigin].join('\n'),
    rows,
    note: manifest.consentGranularity === 'per-capability' ? undefined : TOGETHER_NOTE
  }
}
