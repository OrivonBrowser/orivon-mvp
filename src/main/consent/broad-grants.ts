// Which grants a person is asked about again when a site they gave them while its files were checked loads from a server
// that cannot be checked, and the name that says a person already confirmed one. Pure: no I/O, no Electron.
import { createHash } from 'node:crypto'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { capabilityRisk, isBroadRisk } from '../../standards/risk-table.js'

/** The longest key written out in full; a longer one is named by a digest of its patterns. */
const MAX_READABLE_KEY = 256

/** Kinds the risk table keeps below broad, so their rows keep their colour, that a held grant still opens with no question: bytes nothing can check would use them unasked. `media.screen` is chosen again for each use and stays out. */
const OPENED_WITHOUT_QUESTION: ReadonlySet<CapabilityKind> = new Set<CapabilityKind>(['media.camera', 'media.microphone'])

/** Whether the grant is asked about again: the risk table's broad risk, the table the prompts read (`../../standards/risk-table.ts`), and the kinds a held grant opens with no question. */
export function isBroadGrant (capability: CapabilityKind, patterns: readonly Pattern[]): boolean {
  return OPENED_WITHOUT_QUESTION.has(capability) || isBroadRisk(capabilityRisk(capability, patterns))
}

/** Names a grant for confirmation: its kind and its patterns, sorted and each once, so the same grant has the same name whatever order a manifest listed it in. */
export function grantKey (capability: CapabilityKind, patterns: readonly Pattern[]): string {
  const canonical = JSON.stringify([...new Set(patterns)].sort())
  const readable = `${capability}:${canonical}`
  return readable.length <= MAX_READABLE_KEY ? readable : `${capability}:sha256-${createHash('sha256').update(canonical).digest('hex')}`
}
