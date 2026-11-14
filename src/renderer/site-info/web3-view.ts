import type { SiteTrust } from '../../main/browsing/site-trust.js'
import type { DdocVerdict } from '../../trust/ddoc.js'
import { evaluationListsNames } from '../../trust/score-provider.js'
import type { ProviderVerdict, ScorePart } from '../../trust/score-provider.js'
import { answeredByNote, isScoreLevel, resolvedByNote, sourceCapNote } from '../../trust/website-level.js'
import type { AssessableKind } from '../../trust/website-level.js'
import type { MixProvider } from '../../trust/score-mix.js'
import { paintShield, web3Shield } from '../web3-shield.js'
import { renderServedBy } from './served-by.js'
import { providerMarks } from './marks-view.js'
import { backIcon } from './icons.js'
import { homeElsewhereNote } from '../../trust/domain-binding.js'
import { developerModeNote, hasListedNames, judgedElsewhereNote, unusableNamesNote } from '../../trust/name-binding.js'
import { shortVersion } from '../pages/shared/version-words.js'
import { securityLine, warningLine } from '../../trust/warning-words.js'
import type { MixWarning } from '../../trust/score-mix.js'

// The Web3 Score page. It leads with the Website level of the canonical Web3
// scores page: Level 1 or 2 as this browser observes it, decided by whether
// DDOC holds, and Levels 3 and 4 only as the chosen Web3 Score provider
// judges them, named as that provider's claim. With no judgement they show
// as grey "?" -- unless a developer-only override (`../../main/dev/score-
// levels.ts`) stands in, always named as an override (ADR-0006). Beneath the
// level sits the evidence it rests on: a `.eth` name's chain, the Delivery
// level (the same automatic-vs-override split, on the canonical
// Connection-to-network scale), the pin. Connections and operations are the
// provider's judgement or grey "Not observed yet": the broker keeps no
// connection log (src/trust/README.md).
//
// "Delivery" keeps that name rather than "Connection", which
// `../../trust/connection-ladder.ts` already owns for a different,
// still-unwired per-app axis (the "Connections: Not observed yet" row
// below) -- see that module's own header.

/** How the page shows the kind of identifier a provider would assess. */
const ASSESSABLE_LABELS: Readonly<Record<AssessableKind, string>> = {
  cid: 'CID',
  'bundle-hash': 'Bundle hash',
  arw: 'Arweave transaction',
  btmh: 'Torrent multihash',
  btih: 'Torrent info-hash (SHA-1, an older hash)',
  ethfs: 'EthFS file',
  address: 'Address'
}

/** The level meanings, summarised from the scale in the root README.md. */
const LEVEL_LABELS = [
  'Standard website (Web2)',
  'DDOC: its files match what its owner published',
  'Its own code is open source and runs nothing external without consent',
  'Trustless in every operation and connection'
] as const

/** Level 1 for a page the verifier loaded from a web server over plain HTTP: the same level, named as the red mark names it. */
const UNPROTECTED_LABEL = 'Standard website (Unprotected): loaded over plain HTTP, so anyone on the network could have changed it'

/** The canonical Connection-to-network meanings, summarised the same way. */
export const DELIVERY_LABELS = [
  'Relies on a trusted, centralised party for the bytes',
  'A proven .eth name, its content checked against that name\'s CID or DDOC tree',
  'Trustless for data availability'
] as const

/** The meaning of Level `n` (1 to 4); Level 1 reads Unprotected for a page loaded over plain HTTP. */
export function levelLabel (n: number, unprotected: boolean): string {
  return n === 1 && unprotected ? UNPROTECTED_LABEL : LEVEL_LABELS[n - 1] ?? ''
}

const SCORES_PAGE = 'docs.orivonstack.com/docs/implementations/web3-score'

function bundleHashShort (hash: string): string {
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`
}

/** Opens the page that says what the levels mean. */
type OnHelp = () => void

function rungItem (badgeText: string, labelText: string, state: 'met' | 'unmet' | 'unknown', levelClass?: string, onHelp?: OnHelp): HTMLLIElement {
  const li = document.createElement('li')
  const metLevel = state === 'met' && levelClass !== undefined ? ` ${levelClass}` : ''
  li.className = `rung ${state}${metLevel}`
  const badge = document.createElement('span')
  badge.className = `rung-badge${metLevel}`
  badge.textContent = badgeText
  const label = document.createElement('span')
  label.className = 'rung-label'
  label.textContent = labelText
  li.append(badge, label)
  if (state === 'unknown') {
    const mark = document.createElement(onHelp === undefined ? 'span' : 'button')
    mark.className = 'rung-mark'
    mark.textContent = '?'
    if (onHelp !== undefined && mark instanceof HTMLButtonElement) {
      mark.type = 'button'
      mark.classList.add('rung-help')
      mark.title = 'What the Web3 Score levels mean'
      mark.setAttribute('aria-label', `${badgeText} is not known. What the Web3 Score levels mean`)
      mark.addEventListener('click', onHelp)
    }
    li.append(mark)
  }
  return li
}

/** `n`'s state on a scale that tops out at `automaticMax` without an
 * override: automatically knowable rungs (`n <= automaticMax`) are a plain
 * met/unmet fact; anything past that is 'unknown' (grey "?") unless
 * `displayed` -- the observed level, or an override -- reaches that far. */
function rungState (n: number, displayed: number, automaticMax: number): 'met' | 'unmet' | 'unknown' {
  if (n <= displayed) return 'met'
  return n <= automaticMax ? 'unmet' : 'unknown'
}

function evidenceList (rows: ReadonlyArray<readonly [string, string]>, extraClass = ''): HTMLDListElement {
  const list = document.createElement('dl')
  list.className = `evidence-list${extraClass === '' ? '' : ` ${extraClass}`}`
  for (const [term, value] of rows) {
    const dt = document.createElement('dt')
    dt.textContent = term
    const dd = document.createElement('dd')
    dd.textContent = value
    list.append(dt, dd)
  }
  return list
}

function paragraph (className: string, text: string): HTMLParagraphElement {
  const p = document.createElement('p')
  p.className = className
  p.textContent = text
  return p
}

/** In place of the level's "because" line when it rests on `local-dev` DDOC, so nobody reads it as something a real site could show. */
function localDevNote (): HTMLParagraphElement {
  const p = document.createElement('p')
  p.className = 'dev-note'
  const label = document.createElement('strong')
  label.textContent = 'Developer mode. '
  p.append(label, 'DDOC is marked only because Orivon is running in developer mode on a local origin. A local address has no domain record to anchor a hash tree, so the tree this origin serves is assumed to hold, and no file is compared against it.')
  return p
}

/** What the provider said, in one line; the level list above shows the level itself. */
function providerLine (judged: ProviderVerdict): string {
  switch (judged.status) {
    case 'off': return `Levels 3 and 4 need a Web3 Score provider, and none is chosen (Settings, Web3). What the levels mean: ${SCORES_PAGE}`
    case 'not-assessable': return `A Web3 Score provider judges only a page whose files Orivon checked (Level 2), so ${judged.address} was not asked.`
    case 'pending': return `Asking ${judged.address} for this page's score.`
    case 'unreachable': return `The Web3 Score provider did not answer, so Levels 3 and 4 stay unknown. ${judged.reason}`
    case 'no-score': return `${judged.provider.name} has no score for this page, so Levels 3 and 4 stay unknown.`
    case 'judged': {
      const { level } = judged.evaluation.trustlessity
      const claim = level >= 3 ? `Level ${String(level)} is judged by` : 'Levels 3 and 4 are judged not met by'
      return `${claim} ${judged.provider.name} (${judged.provider.address}), evaluated ${judged.evaluation.evaluated}. Not observed by this browser.`
    }
  }
}

/** Why a provider's judgement is not counted at this address: by the names it lists, or, when it lists none, by the manifest. */
export function notCountedNote (trust: SiteTrust, judged: Extract<ProviderVerdict, { status: 'judged' }>): string {
  const { names } = judged.evaluation
  if (hasListedNames(names)) return judgedElsewhereNote(judged.provider.name, names)
  return evaluationListsNames(judged.evaluation)
    ? unusableNamesNote(judged.provider.name)
    : homeElsewhereNote(judged.provider.name, trust.binding, trust.homeDomain)
}

/** The level's heading with the marks a provider drew for it beside it. */
function headingWith (heading: HTMLElement, marks: HTMLElement): HTMLElement {
  const row = document.createElement('div')
  row.className = 'level-head'
  row.append(heading, marks)
  return row
}

function levelSection (trust: SiteTrust, onHelp: OnHelp): HTMLElement[] {
  const { level, because, assessable } = trust.level
  const displayed = trust.displayedLevel
  const overridden = trust.levelOverride !== undefined
  const judged = !overridden && trust.judged.status === 'judged' && level === 2 && !trust.judgedElsewhere ? trust.judged : undefined
  const list = document.createElement('ul')
  list.className = 'rung-list level-list'
  const unprotected = !overridden && displayed === 1 && trust.server?.protected === false
  LEVEL_LABELS.forEach((label, index) => {
    const n = index + 1
    list.append(rungItem(`L${String(n)}`, levelLabel(n, unprotected), rungState(n, displayed, judged === undefined ? 2 : 4), `level-${String(n)}`, onHelp))
  })
  const assessed = assessable === undefined
    ? 'Nothing: this page has neither a CID nor a bundle hash.'
    : `${ASSESSABLE_LABELS[assessable.kind]} ${assessable.value}`
  const becauseText = overridden || judged !== undefined ? `Observed by this browser: Level ${String(level)}. ${because}` : because
  const disclaimer = overridden
    ? `Level ${String(displayed)} is a developer override (ORIVON_SCORE_LEVELS_FILE): not observed, and no provider judged it.`
    : trust.judgedElsewhere && trust.judged.status === 'judged'
      ? notCountedNote(trust, trust.judged)
      : trust.homePending
        ? 'Reading the manifest of this page to see where it says it lives.'
        : trust.nameBinding === 'developer-mode' && trust.judgedShown ? `${providerLine(trust.judged)} ${developerModeNote()}` : providerLine(trust.judged)
  const summary = judged?.evaluation.summary
  const heading = paragraph('section-heading', `Website level ${String(displayed)}`)
  const marks = providerMarks(trust)
  const servedBy = renderServedBy(trust)
  return [
    ...(marks === undefined ? [heading] : [headingWith(heading, marks)]),
    list,
    ...(trust.ddoc.status !== 'local-dev'
      ? [paragraph('level-because', becauseText)]
      : overridden || judged !== undefined ? [localDevNote(), paragraph('level-because', `Observed by this browser: Level ${String(level)}.`)] : [localDevNote()]),
    ...(servedBy === undefined ? [] : [servedBy]),
    paragraph('disclaimer', disclaimer),
    ...(trust.answeredBy !== undefined && trust.answeredBy.length > 0 ? [paragraph('level-answered-by', trust.answeredByRecord === true ? resolvedByNote(trust.answeredBy.join(', ')) : answeredByNote(trust.answeredBy, trust.connection === 'secure'))] : []),
    ...(trust.cappedBySource && trust.sourceCap !== undefined ? [paragraph('level-capped', sourceCapNote(trust.sourceCap))] : []),
    ...(summary === undefined ? [] : [paragraph('judged-summary', summary)]),
    paragraph('assessable', `A provider would assess: ${assessed}`)
  ]
}

/** What a provider that judged nothing says in the list of every provider. */
const SAYS_WORDS = { 'not-judged': 'not judged', 'no-answer': 'did not answer', asking: 'still asking' } as const

function providerRow (provider: MixProvider): HTMLLIElement {
  const li = document.createElement('li')
  li.className = 'provider-row'
  const name = document.createElement('span')
  name.className = 'provider-name'
  name.textContent = provider.name
  li.append(name)
  if (provider.first) {
    const first = document.createElement('span')
    first.className = 'provider-first'
    first.textContent = 'first'
    li.append(first)
  }
  const says = document.createElement('span')
  says.className = 'provider-says'
  if (typeof provider.says === 'string') {
    says.classList.add('silent')
    says.textContent = SAYS_WORDS[provider.says]
  } else {
    const shield = web3Shield()
    paintShield(shield, isScoreLevel(provider.says.level) ? provider.says.level : null)
    const level = document.createElement('span')
    level.textContent = `Level ${String(provider.says.level)}`
    says.append(shield, level)
  }
  li.append(says)
  return li
}

/** Every provider that was asked, in the person's order, with what each said: the level shown is the first one's that judged the page, and here is how the others stand. Left out when one provider was asked. */
function providersSection (trust: SiteTrust): HTMLElement[] {
  const { providers } = trust.mix
  if (providers.length < 2) return []
  const list = document.createElement('ul')
  list.className = 'provider-list'
  list.append(...providers.map(providerRow))
  return [document.createElement('hr'), paragraph('section-heading', 'Every provider'), list]
}

/** The longest provider name the warnings spell out: the page wraps what is long, but a provider names itself. */
const WARNING_NAME_CHARS = 80

function warningRow (warning: MixWarning): HTMLLIElement {
  const li = document.createElement('li')
  li.className = 'warning-row'
  li.append(paragraphSpan('warning-text', warningLine([warning], WARNING_NAME_CHARS) ?? ''))
  if (warning.note !== undefined) li.append(paragraphSpan('warning-note', warning.note))
  return li
}

function paragraphSpan (className: string, text: string): HTMLSpanElement {
  const span = document.createElement('span')
  span.className = className
  span.textContent = text
  return span
}

/** Every warning any provider gave, named by the provider and in its order, above the level it does not change: a warning is never folded into a level. Nothing when none warns. */
function warningsSection (trust: SiteTrust): HTMLElement[] {
  const { warnings } = trust.mix
  if (warnings.length === 0) return []
  const list = document.createElement('ul')
  list.className = 'warning-list'
  list.append(...warnings.map(warningRow))
  return [paragraph('section-heading', 'Warnings'), list, document.createElement('hr')]
}

/** The lowest Security level any provider gave, whose it is, and the note it gave with it. Nothing when none gave one. */
function securitySection (trust: SiteTrust): HTMLElement[] {
  const { security } = trust.mix
  if (security === null) return []
  return [document.createElement('hr'), paragraph('security-line', securityLine(security)), ...(security.note === undefined ? [] : [paragraph('security-note', security.note)])]
}

/** Operations run 1 to 5, Level 4 and up green; connections run 1 to 3, coloured as the Delivery scale is. */
function partColour (level: number, scale: 'operation' | 'connection'): string {
  if (scale === 'operation') return `level-${String(Math.min(level, 4))}`
  return level <= 1 ? 'level-1' : level === 2 ? 'level-3' : 'level-4'
}

function partList (parts: readonly ScorePart[], scale: 'operation' | 'connection'): HTMLUListElement {
  const list = document.createElement('ul')
  list.className = 'rung-list part-list'
  for (const part of parts) {
    const privacy = part.trustlessity.privacy ? ' + Privacy' : ''
    const item = rungItem(`L${String(part.trustlessity.level)}`, `${part.name}${privacy}`, 'met', partColour(part.trustlessity.level, scale))
    if (part.note !== undefined) {
      const note = document.createElement('span')
      note.className = 'part-note'
      note.textContent = part.note
      item.querySelector('.rung-label')?.append(note)
    }
    list.append(item)
  }
  return list
}

/** The provider's operations and connections, when it judged this page and listed any. */
function judgedParts (trust: SiteTrust): HTMLElement[] {
  if (trust.judged.status !== 'judged' || trust.levelOverride !== undefined || trust.level.level !== 2 || trust.judgedElsewhere) return []
  const { provider, evaluation } = trust.judged
  const sections: HTMLElement[] = []
  if (evaluation.operations.length > 0) sections.push(document.createElement('hr'), paragraph('section-heading', `Operations, judged by ${provider.name}`), partList(evaluation.operations, 'operation'))
  if (evaluation.connections.length > 0) sections.push(document.createElement('hr'), paragraph('section-heading', `Connections, judged by ${provider.name}`), partList(evaluation.connections, 'connection'))
  return sections
}

function deliverySection (trust: SiteTrust, onHelp: OnHelp): HTMLElement[] {
  const displayed = trust.displayedDelivery
  const overridden = trust.deliveryOverride !== undefined
  const list = document.createElement('ul')
  list.className = 'rung-list delivery-list'
  DELIVERY_LABELS.forEach((label, index) => {
    const n = index + 1
    list.append(rungItem(`D${String(n)}`, label, rungState(n, displayed, 2), n === 1 ? 'level-1' : n === 2 ? 'level-3' : 'level-4', onHelp))
  })
  const disclaimer = overridden
    ? `Level D${String(displayed)} is a developer override (ORIVON_SCORE_LEVELS_FILE): not observed.`
    : 'D3 needs fetching peer-to-peer, which this browser does not yet do.'
  return [
    paragraph('section-heading', `Delivery level D${String(displayed)}`),
    list,
    paragraph('disclaimer', disclaimer)
  ]
}

// Says only what was compared. The anchor is the site's own host, so a
// match is never worded as proof of who owns the domain (ADR-0029). A
// `.eth` name's own anchor is its contenthash, shown in the Name rows
// instead.
function ddocLabel (ddoc: DdocVerdict): string {
  switch (ddoc.status) {
    case 'not-checked': return 'Not checked: this site is not kept offline'
    case 'local-dev': return 'Served by this local origin, counted in developer mode only'
    case 'not-published': return 'Not published by this site'
    case 'verified': return 'Files match the hash tree this site publishes (same host)'
    case 'failed': {
      if (ddoc.differingCount === 0) return 'Failed: the published hash tree contradicts its own root'
      const more = ddoc.differingCount > ddoc.differing.length ? ', …' : ''
      return `Failed: ${String(ddoc.differingCount)} file(s) differ from what this site publishes: ${ddoc.differing.join(', ')}${more}`
    }
  }
}

export function renderWeb3Page (container: HTMLElement, trust: SiteTrust | null, onBack: () => void, onHelp: OnHelp): void {
  container.replaceChildren()

  const backRow = document.createElement('button')
  backRow.type = 'button'
  backRow.className = 'back-row'
  backRow.append(backIcon())
  const backLabel = document.createElement('span')
  backLabel.textContent = 'Web3 Score'
  backRow.append(backLabel)
  backRow.addEventListener('click', onBack)
  container.append(backRow)

  if (trust === null) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = 'Not available for this page.'
    container.append(empty)
    return
  }

  container.append(...warningsSection(trust))
  container.append(...levelSection(trust, onHelp))
  container.append(...securitySection(trust))
  container.append(...providersSection(trust))

  if (trust.name !== undefined) {
    container.append(document.createElement('hr'), paragraph('section-heading', 'Name'))
    container.append(evidenceList(trust.name.rows.map((row) => [row.term, row.value] as const)))
  }

  container.append(document.createElement('hr'))
  container.append(...deliverySection(trust, onHelp))

  if (trust.pin !== undefined) {
    container.append(document.createElement('hr'))
    const rows: Array<[string, string]> = [
      ['Bundle hash', bundleHashShort(trust.pin.bundleHash)],
      ['Version', shortVersion(trust.pin.version)],
      ['Pinned', new Date(trust.pin.pinnedAt).toLocaleString()]
    ]
    if (trust.name === undefined) rows.push(['DDOC', ddocLabel(trust.ddoc)])
    const coverage = trust.delivery.evidence.pinCoverage
    if (coverage !== undefined) {
      const total = coverage.pinnedRequests + coverage.thirdPartyRequests
      rows.push(['Pin coverage', total === 0 ? 'No requests observed yet' : `${coverage.pinnedRequests} of ${total} requests from the pinned bundle`])
    }
    container.append(evidenceList(rows))
  }

  container.append(...judgedParts(trust))
  container.append(document.createElement('hr'))

  const unknownRows: Array<[string, string]> = [['Connections', 'Not observed yet'], ['Operations', 'Not observed yet']]
  if (trust.ddoc.status === 'local-dev') container.append(evidenceList([['DDOC', ddocLabel(trust.ddoc)]]))
  else if (trust.pin === undefined && trust.name === undefined) unknownRows.unshift(['DDOC', ddocLabel(trust.ddoc)])
  container.append(evidenceList(unknownRows, 'unknown'))

  container.append(paragraph('disclaimer', 'Observed by this browser, never guaranteed.'))
}
