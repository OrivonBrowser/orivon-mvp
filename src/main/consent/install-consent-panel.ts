// What the first-visit question says, as data: the header lines, one switch row per capability being decided and one per
// group of each code the manifest declares, and the line about capabilities asked for together. Pure and I/O-free, like
// ./grant-prompt-render.ts, so it is tested against real manifests; ./install-consent-prompt.ts puts it to the person.
import type { CodeGrantPlan } from '../../broker/use-contracts.js'
import type { CapabilityKind, Manifest } from '../../contracts/index.js'
import { homeLine, originHost } from '../../trust/home-line.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import { MAX_CHOICES } from '../shell/question/question-spec.js'
import type { QuestionChoice, QuestionSpec } from '../shell/question/question-spec.js'
import { offerCapability } from './capability-row.js'
import { describeDeclaredCodes } from './code-grant-words.js'
import type { DeclaredCodeRow, FactsOf } from './code-grant-words.js'
import { shownGrantRisk, softenedLine } from './grant-level.js'
import { warningFacts } from '../../trust/warning-words.js'
import { extensionsOnSiteLine } from './grant-prompt-extensions.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import { needsDoublePress } from './risk-scale.js'
import type { RiskLevel } from './risk-scale.js'
import type { SofteningAnswer } from './score-softening.js'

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

/** The codes a manifest declares, as far as the question needs them: what is still to be asked (`broker.use.plan`) and what the browser knows of each. */
export interface InstallPanelCodes {
  readonly plan: CodeGrantPlan
  readonly factsOf: FactsOf
}

export interface InstallPanelContent {
  readonly warning: boolean
  readonly title: string
  readonly message: string
  /** The claimed name first and the address last (AR-03); the panel shows the address in its own header and drops the repeat. */
  readonly detail: string
  readonly rows: readonly InstallPanelRow[]
  /** One row per group of a declared code, after the capability rows. */
  readonly codeRows: readonly DeclaredCodeRow[]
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
  keptOffline = true,
  codes?: InstallPanelCodes
): InstallPanelContent {
  const rows: InstallPanelRow[] = []
  for (const capability of capabilities) {
    const offered = offerCapability(manifest, capability, level, origin)
    if (offered === undefined) continue
    const { risk, softened } = shownGrantRisk(capability, offered.patterns, level)
    rows.push({ capability, warning: offered.warning, risk, softened, message: offered.message, explanation: offered.explanation })
  }
  const codeRows = codes === undefined ? [] : describeDeclaredCodes(codes.plan, codes.factsOf, { enabled: true, firstPriorityLevel4: level === 4, anyWarning: false }, MAX_CHOICES - rows.length)
  const displayOrigin = formatOriginForDisplay(origin)
  const home = homeLine(originHost(origin), manifest.domain)
  const extensions = extensionsOnSiteLine(extensionsOnSite)
  return {
    warning: rows.some((row) => row.warning),
    title: displayOrigin,
    message: 'This Web3site wants to:',
    detail: [`Claims to be "${manifest.name}".`, ...(home === undefined ? [] : [home]), ...(extensions === undefined ? [] : [extensions]), ...(keptOffline ? [KEEP_OFFLINE_LINE] : []), displayOrigin].join('\n'),
    rows,
    codeRows,
    // The line is about the capabilities asked for together; a question that asks only about codes has none to name.
    note: manifest.consentGranularity === 'per-capability' || rows.length === 0 ? undefined : TOGETHER_NOTE
  }
}

/** The buttons, by index: the answer a press stands for is `./install-consent-prompt.ts`'s. */
export const GRANT_ALL = 0
export const CLOSE = 1

/**
 * The question as the panel is asked it: the capability rows (each switch off to start with), then the rows of the declared
 * codes, and Grant all and Close. `display` is the origin as `./grant-prompt-origin.ts` formats it and `detail` the lines
 * under the message. Grant all answers every row whatever the switches say, so it needs two presses whenever any row is
 * high or severe; Close answers the rows switched on, so it does while one of those is.
 */
export function installConsentQuestion (display: string, content: InstallPanelContent, detail: string, softening: SofteningAnswer): QuestionSpec {
  const risks = [...content.rows, ...content.codeRows].map((row) => row.risk)
  const grantsRisky = needsDoublePress(risks)
  const worst = risks.includes('severe') ? 'severe' : 'high'
  const choices: QuestionChoice[] = content.rows.map((row) => {
    const rowDetail = row.softened ? softenedLine(display, softening.badge) : row.explanation
    return { id: row.capability, icon: row.capability, message: row.message, warning: row.warning, risk: row.risk, ...(rowDetail === undefined ? {} : { detail: rowDetail }) }
  })
  // A capability row that is softened says so in its own detail, so the shared line is added only when no such row does.
  const facts = [...warningFacts(softening.warnings ?? []), ...(content.codeRows.some((row) => row.softened) && !content.rows.some((row) => row.softened) ? [softenedLine(display, softening.badge)] : [])]
  return {
    kind: 'consent',
    origin: display,
    warning: content.warning,
    title: content.title,
    message: content.message,
    detail,
    choices: [...choices, ...content.codeRows.map((row) => row.choice)],
    ...(content.note === undefined ? {} : { choicesNote: content.note }),
    ...(facts.length === 0 ? {} : { facts }),
    ...(softening.badge === undefined ? {} : { badge: softening.badge }),
    buttons: ['Grant all', 'Close'],
    cancelId: CLOSE,
    guarded: [GRANT_ALL, CLOSE],
    ...(grantsRisky ? { doublePress: [GRANT_ALL], doublePressNote: `Press Grant all twice: it grants every row, and one is ${worst} risk.` } : {}),
    doublePressWhenRisky: [CLOSE],
    focus: 'dialog'
  }
}
