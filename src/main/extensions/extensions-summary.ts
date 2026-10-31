// What the list of extensions says of each one at a glance, as three chips: where it came from, how far it reaches and how the
// Web3 Score judged it. The access chip takes the colour of the one risk table, so it agrees with the install question. Pure: the
// facts come from the registry entry, the manifest and the person's choice of sites (`extension-prefs.ts`).
import { hostReach } from '../../broker/policy/extension-manifest.js'
import { friendlyHost } from '../../broker/policy/extension-permission-words.js'
import type { ExtensionInstallScore } from '../../broker/policy/extension-install-description.js'
import { integrationGrantRisk } from '../../standards/risk-table.js'
import { riskLevelOf } from '../consent/risk-scale.js'
import { isBuiltInExtension } from '../integrations/builtins/extensions.js'
import type { ExtensionPart } from './extensions-detail-parts.js'
import type { ExtensionPrefs } from './extension-prefs.js'
import { buildExtensionRow } from './extensions-view.js'
import type { ExtensionFacts } from './extensions-view.js'
import type { InstalledExtension } from './registry.js'
import { limitPatterns, siteLimitOf } from './site-access-patterns.js'

/** `plain` carries no verdict; the others are the colours of a low, medium and high risk. */
export type ChipTone = 'plain' | 'green' | 'amber' | 'red'

export interface Chip {
  readonly label: string
  readonly tone: ChipTone
}

export interface ExtensionSummary {
  readonly id: string
  readonly name: string
  /** A `data:` URL, or undefined when the manifest names no icon that could be read. */
  readonly iconDataUrl: string | undefined
  readonly enabled: boolean
  readonly source: Chip
  readonly access: Chip
  readonly score: Chip
}

/** What a provider judged of the extension's copy; only a copy a site carried has been. */
export type ExtensionJudgement = Pick<ExtensionInstallScore, 'level' | 'by'>

const plain = (label: string): Chip => ({ label, tone: 'plain' })

export function sourceChip (entry: InstalledExtension): Chip {
  if (isBuiltInExtension(entry.id)) return plain('Built in')
  switch (entry.source.kind) {
    case 'store': return plain('Chrome Web Store')
    case 'file': return plain('From a file')
    case 'site': return plain('From a site')
    case 'unpacked': return plain('Unpacked')
  }
}

const TONE_OF_LEVEL = { low: 'green', medium: 'amber', high: 'red', severe: 'red' } as const

const sitesWords = (count: number): string => `${String(count)} ${count === 1 ? 'site' : 'sites'}`

/** The sites the extension can read and change: the ones the person limited it to, else the ones its manifest asks for. */
export function accessChip (facts: ExtensionFacts, siteAccess: ExtensionPrefs['siteAccess']): Chip {
  if (facts.manifestFacts === undefined) return plain('Unknown')
  const limit = siteLimitOf(siteAccess)
  if (limit !== undefined && limit.length === 0) return { label: 'No sites', tone: 'green' }
  const declared = facts.manifestFacts.hostPatterns
  const patterns = limit === undefined ? declared : limitPatterns(declared, limit)
  const reach = hostReach({ ...facts.manifestFacts, hostPatterns: patterns })
  if (reach === 'none') return { label: 'No sites', tone: 'green' }
  const tone = TONE_OF_LEVEL[riskLevelOf(integrationGrantRisk('extension', reach))]
  if (reach === 'all-sites') return { label: 'All sites', tone }
  const count = new Set(patterns.map(friendlyHost)).size
  return { label: sitesWords(count), tone }
}

export function scoreChip (judgement: ExtensionJudgement | undefined): Chip {
  return plain(judgement === undefined ? 'Not judged' : `L${String(judgement.level)} (${judgement.by})`)
}

export function summarizeExtension (
  entry: InstalledExtension,
  facts: ExtensionFacts,
  input: { readonly siteAccess: ExtensionPrefs['siteAccess'], readonly judgement?: ExtensionJudgement }
): ExtensionSummary {
  const row = buildExtensionRow(entry, facts)
  return {
    id: row.id,
    name: row.name,
    iconDataUrl: row.iconDataUrl,
    enabled: row.enabled,
    source: sourceChip(entry),
    access: accessChip(facts, input.siteAccess),
    score: scoreChip(input.judgement)
  }
}

/**
 * The three chips a list card shows. No judgement is kept for an installed extension yet, so the score reads as not judged until
 * the copy a site carried leaves its judgement with the registry entry.
 */
export const summaryPart: ExtensionPart = (entry, facts, deps) => {
  const { source, access, score } = summarizeExtension(entry, facts, { siteAccess: deps.prefs.get(entry.id).siteAccess })
  return { chips: { source, access, score } }
}
