// The Website level of the canonical Web3 scores page, as far as this
// browser can observe it: Level 1 or Level 2. Level 3 and above are judged,
// and only a Web3 Score provider may give them (`score-provider.ts`); a
// developer-only override (`../main/dev/score-levels.ts`) can stand in for
// one, for previewing the UI. `displayedLevel` below is the one place
// "observed, judged or overridden" is decided -- every caller shows that, and
// names the provider or the override, never claiming either as observed
// (ADR-0006).

import type { DdocVerdict } from './ddoc.js'

export type ObservedLevel = 1 | 2

/** The full canonical scale -- what a shield, a panel row or a dialog may
 * ever DISPLAY. `ObservedLevel` stays narrower on purpose: nothing in this
 * file can compute a 3 or a 4, so a caller that skips `displayedLevel` and
 * reads `WebsiteLevel.level` directly can never claim one either. */
export type ScoreLevel = ObservedLevel | 3 | 4

function isScoreLevel (level: number): level is ScoreLevel {
  return level === 1 || level === 2 || level === 3 || level === 4
}

/** The level to show: the override when one exists, then a provider's judged
 * Level 3 or 4, then what this browser observed. A judged level counts only
 * over Level 2: it describes the files an identifier names, and only DDOC
 * shows those are the files served. Levels 1 and 2 are observed, so a judged
 * 1 or 2 only says 3 and 4 are not met. Grant warnings read only the
 * developer override, never this, so a provider cannot silence one (ADR-0054). */
export function displayedLevel (observed: ObservedLevel, override: ScoreLevel | undefined, judged?: number): ScoreLevel {
  if (override !== undefined) return override
  return observed === 2 && judged !== undefined && judged >= 3 && isScoreLevel(judged) ? judged : observed
}

/** A `.eth` site's content, as the verifier served it now or as an installed app's pin recorded it. */
export interface ContentEvidence {
  readonly source: 'live' | 'pinned'
  readonly cid: string
  /** Whether every pointer from the name to the CID was proven: false through a DNSLink. */
  readonly pointersVerified: boolean
  /** A file of a live page that failed its check from every source. */
  readonly failedResource?: string
}

export interface WebsiteLevel {
  readonly level: ObservedLevel
  /** Why this level, in one sentence a person can read. */
  readonly because: string
  /** What a Web3 Score provider would assess: the CID of IPFS content, or a hash-pinned app's bundle hash. */
  readonly assessable: { readonly kind: 'cid' | 'bundle-hash', readonly value: string } | undefined
}

function contentLevel (content: ContentEvidence): { level: ObservedLevel, because: string } {
  if (content.failedResource !== undefined) {
    return { level: 1, because: `A file of this site failed its check from every source and was not shown (${content.failedResource}). Someone may be tampering with it.` }
  }
  const checked = content.source === 'live' ? 'Every file shown was checked' : 'Every file was checked, when it was kept offline,'
  return content.pointersVerified
    ? { level: 2, because: `${checked} against the content this name points to on Ethereum.` }
    : { level: 2, because: `${checked} against the content a DNSLink record names. That record is ordinary DNS, which the Delivery level below shows unproven.` }
}

function hostedLevel (ddoc: DdocVerdict, servedFromPin: boolean): { level: ObservedLevel, because: string } {
  switch (ddoc.status) {
    case 'verified': return servedFromPin
      ? { level: 2, because: 'The files kept offline match the hash tree this site publishes, which is DDOC. The tree sits on the site\'s own host.' }
      : { level: 1, because: 'The files kept offline match the hash tree this site publishes, but this page was not served from them.' }
    case 'failed': return { level: 1, because: 'The files kept offline differ from the hash tree this site publishes. Someone may have altered them.' }
    case 'not-published': return { level: 1, because: 'This site publishes no hash tree, so nothing ties its files to what its owner published.' }
    case 'not-checked': return { level: 1, because: 'This site is not kept offline, so its files have not been checked against any hash tree.' }
    case 'local-dev': return { level: 2, because: 'This local origin serves a DDOC hash tree. It counts only because Orivon is running in developer mode.' }
  }
}

/**
 * Level 2 whenever DDOC holds, as the canonical page defines it: a site's
 * files match the hashes its owner published, whether IPFS content does so
 * by design or a site publishes its hash tree (`ADR-0029`). How well that
 * anchor is held, a name proven on Ethereum or a DNS record, is evidence
 * beside the level, never part of it.
 */
export function websiteLevel (content: ContentEvidence | undefined, ddoc: DdocVerdict, bundleHash: string | undefined, servedFromPin: boolean): WebsiteLevel {
  const assessable = content !== undefined
    ? { kind: 'cid' as const, value: content.cid }
    : bundleHash !== undefined ? { kind: 'bundle-hash' as const, value: bundleHash } : undefined
  return { ...(content !== undefined ? contentLevel(content) : hostedLevel(ddoc, servedFromPin)), assessable }
}
