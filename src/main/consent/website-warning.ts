// What the code-grant question says more when the page asking is an ordinary website, one the broker holds no manifest for, instead of a
// Web3site. A website's code is whatever its server sends, so the words say what a Web3site's code is held to and this page's is not, and
// then what the group asked for lets the page do. One table names the groups that carry it, so a question for any of them reads the same.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { pairsOf } from './code-row-pairs.js'
import type { RowPairs } from './code-row-pairs.js'

/** A group a website's question warns about: the module's code, its group, and what allowing it lets a page do. */
interface WarnedGroup {
  readonly code: string
  readonly group: string
  readonly allows: string
}

const WARNED_GROUPS: readonly WarnedGroup[] = [
  { code: 'LLM_0_1', group: 'respond', allows: 'If you allow this, the page can send your AI model anything it likes, read every answer, and send the answers anywhere on the web. It spends your model\'s usage up to the daily limit set above.' },
  { code: 'WEB_FETCH_0_1', group: 'read', allows: 'If you allow this, the page can read other websites\' pages through this computer, and send what it knows out in the addresses it asks for. You are asked again before each website it reads.' }
]

/** The sentence the question's message starts with, which the warning style draws as its headline. */
export const WEBSITE_WARNING_LEAD = 'This is an ordinary website, not a Web3site.'

/** What every website warning says first: what a Web3site's code is held to, and that this page's is not. */
export const WEBSITE_CODE_LINE = 'A Web3site\'s code is fixed by its address and checked against it when it loads. This page\'s code is whatever its server sends, and the server can change it at any time.'

/** The line about the buttons that need a second press. */
export const WEBSITE_WARNING_NOTE = 'Press Only this time or Allow on this site twice: Orivon cannot check the code of this page.'

function warnedBy (pair: { readonly code: string, readonly group: string | undefined }): WarnedGroup | undefined {
  const module = moduleCodeOf(pair.code)
  return module === undefined ? undefined : WARNED_GROUPS.find((entry) => entry.code === module && entry.group === pair.group)
}

/** True when a row asks for a group a website is warned about, whichever profile of the code it names, and whichever code leads a row that stands for several: the question a website's warning is added to. */
export function warnsWebsite (rows: readonly RowPairs[]): boolean {
  return rows.flatMap(pairsOf).some((pair) => warnedBy(pair) !== undefined)
}

/** The lines above the buttons of a website's question, shown as written: the line about its code, then what each warned group allows, once; empty when no row is warned about. */
export function websiteWarningDetail (rows: readonly RowPairs[]): string {
  const allowed = [...new Set(rows.flatMap(pairsOf).flatMap((pair) => warnedBy(pair)?.allows ?? []))]
  return allowed.length === 0 ? '' : [WEBSITE_CODE_LINE, ...allowed].join('\n')
}
