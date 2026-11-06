// What the report says of the scans: how many ran, what they found by kind, how they ended and what the person answered. Counts and fixed words
// only; a path, a content id or anything a rule matched has no place here. The same figures go to the log, one line a scan.

import type { FindingKind, ScanReport } from './types.js'
import type { GateAnswer } from './answers.js'

export type NotScanned = 'invalid' | 'not-kept' | 'unavailable' | 'cancelled'

export interface PublishScanReading {
  readonly scans: number
  readonly files: number
  readonly bytes: number
  /** Scans that found nothing a person must answer for. */
  readonly clean: number
  /** Scans that found a blocking finding, so a sheet was shown. */
  readonly blocked: number
  /** Scans a bound cut short, or that could not read a file. */
  readonly incomplete: number
  /** Asked to scan, and could not: the CID is not kept by the caller, the node did not answer, the caller left. */
  readonly notScanned: Readonly<Record<NotScanned, number>>
  readonly findings: Readonly<Record<FindingKind, number>>
  /** The sheet's answers, and the ones a remembered answer gave without a sheet. */
  readonly answers: Readonly<Record<GateAnswer | 'dismissed' | 'remembered', number>>
}

const KINDS: readonly FindingKind[] = ['secret', 'location', 'image-metadata', 'source-map', 'other-server', 'limit', 'unreadable']

export class ScanStats {
  #scans = 0
  #files = 0
  #bytes = 0
  #clean = 0
  #blocked = 0
  #incomplete = 0
  readonly #notScanned: Record<NotScanned, number> = { invalid: 0, 'not-kept': 0, unavailable: 0, cancelled: 0 }
  readonly #findings = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<FindingKind, number>
  readonly #answers: Record<GateAnswer | 'dismissed' | 'remembered', number> = { publish: 0, exclude: 0, 'ask-agent': 0, dismissed: 0, remembered: 0 }

  constructor (private readonly log: (line: string) => void) {}

  scanned (report: ScanReport): void {
    this.#scans += 1
    this.#files += report.files
    this.#bytes += report.bytes
    const counts = new Map<FindingKind, number>()
    for (const finding of report.findings) {
      this.#findings[finding.kind] += 1
      counts.set(finding.kind, (counts.get(finding.kind) ?? 0) + 1)
    }
    const blocking = report.findings.some((finding) => finding.severity === 'block')
    if (blocking) this.#blocked += 1
    else this.#clean += 1
    if (report.findings.some((finding) => finding.kind === 'limit' || finding.kind === 'unreadable')) this.#incomplete += 1
    const found = [...counts.entries()].map(([kind, count]) => `${kind} ${String(count)}`).join(', ')
    this.log(`[publish-scan] scanned ${String(report.files)} files, ${String(report.bytes)} bytes in ${String(report.ms)} ms: ${found === '' ? 'nothing found' : found}${report.omitted > 0 ? `, ${String(report.omitted)} more not listed` : ''}`)
  }

  notScannedBecause (reason: NotScanned): void {
    this.#notScanned[reason] += 1
    this.log(`[publish-scan] not scanned: ${reason}`)
  }

  answered (answer: GateAnswer | 'dismissed' | 'remembered'): void {
    this.#answers[answer] += 1
    this.log(`[publish-scan] answer: ${answer}`)
  }

  reading (): PublishScanReading {
    return {
      scans: this.#scans, files: this.#files, bytes: this.#bytes, clean: this.#clean, blocked: this.#blocked, incomplete: this.#incomplete,
      notScanned: { ...this.#notScanned }, findings: { ...this.#findings }, answers: { ...this.#answers }
    }
  }
}
