// The question an install asks, as data: what the person is told about the integrations a site offers, a row for each thing
// they would be granting, and how the answer is read. Pure: the plan, the score and the tests that ran are handed in, and the
// panel is asked by the caller. Only a press of 'Add to browser' adds anything; Escape, a closed tab and Cancel add nothing.
import { formatStandardCode, parseStandardCode } from '../../broker/policy/standard-code.js'
import type { IntegrationType } from '../../contracts/index.js'
import { warningFacts } from '../../trust/warning-words.js'
import type { GrantedUse, IntegrationGrantItem } from '../../integrations/grant-record.js'
import type { ConformanceReport } from '../../standards/conformance.js'
import type { ConnectionRating } from '../standards/connection-levels.js'
import { SHARE_GRANT_ID } from '../../standards/risk-table.js'
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
import { askedBudget, budgetAmount } from '../consent/daily-budget.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { endingsWords } from '../consent/name-endings.js'
import { softenedLine } from '../consent/grant-level.js'
import { riskLevelOf, shownRisk } from '../consent/risk-scale.js'
import type { RiskLevel } from '../consent/risk-scale.js'
import type { SofteningAnswer } from '../consent/score-softening.js'
import { MAX_CHOICES } from '../shell/question/question-spec.js'
import type { QuestionChoice, QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { typeWords } from './install-refusals.js'
import type { PlannedGrant } from './install-plan.js'
import { integrationSays, onlyReads } from './planned-uses.js'
import type { PlannedGroup, PlannedUse } from './planned-uses.js'
import { holdsWalletAndWeb } from './reach-checks.js'
import { CHANNEL_WORDS } from './reach-tables.js'
import { UNPACKED_SOURCE_FACT, unpackedOriginLine, unpackedPlaceOf } from '../unpacked/unpacked-words.js'

/** The buttons, by index. */
export const CANCEL = 0
export const ADD_TO_BROWSER = 1

/** What the question needs of one integration it asks about. */
export interface PromptItem {
  readonly id: string
  readonly name: string
  readonly type: IntegrationType
  readonly grants: readonly PlannedGrant[]
  readonly uses: readonly PlannedUse[]
  /** The optional uses a rule of this version refuses to the integration, in the words the report and its page say them in: it is added without them, and the question says so. Absent: none. */
  readonly leftOff?: readonly string[]
  /** What each code the integration uses is called ("Ethereum network"), by code; a code that has no title is written as it is. */
  readonly titles: Readonly<Record<string, string>>
  /** The tests that were run on it before this question, or undefined when none was. */
  readonly conformance: ConformanceReport | undefined
  /** The integration level of a network node, by the Web3 Score providers' word on the content it runs from; absent when it was not asked (any other type). */
  readonly connection?: ConnectionRating | 'not rated'
  /** The vetted icon the integration names, as a `data:` URL: drawn beside the name when the question is about this one integration alone. */
  readonly icon?: string
  /** For a name resolver: the endings of the names it answers, as it declares them. Set by the install question, which says that sites already allowed to look up names will reach it for them; absent when nothing new reaches it (an update). */
  readonly namespaces?: readonly string[]
  /** An optional group starts switched on only when it only reads (`onlyReads`); each that writes, spends or publishes starts off and the person turns it on. Absent: every optional row starts on. */
  readonly readsStartOn?: true
  /** An AI agent that holds the wallet's codes beside codes that can send data out, which only that type may: the question says so in one line. */
  readonly walletAndWeb?: true
}

/** The mark of a question about an integration that holds both the wallet and the web, from all it would hold: an update's question lists only what is new. */
export const walletAndWebOf = (type: IntegrationType, uses: readonly PlannedUse[]): Pick<PromptItem, 'walletAndWeb'> => holdsWalletAndWeb(type, uses) ? { walletAndWeb: true } : {}

/** What the question says of an AI agent that holds both. True in every mode of the agent and of every code: the Account's or the payment's own sheet asks, and where neither does, the agent's confirmation, which no mode answers (`../agent-floor/gate.ts`). */
const WALLET_AND_WEB_WORDS = 'can read the web and ask you to sign or pay: every payment and signature still needs your press.'

const walletAndWebFacts = (list: readonly PromptItem[]): string[] => list.filter((item) => item.walletAndWeb === true).map((item) => `${list.length === 1 ? 'It' : item.name} ${WALLET_AND_WEB_WORDS}`)

/** How an integration of `type` starts its optional rows: an AI agent with only the groups that read on, any other type with every one on. */
export const readsStartOnOf = (type: IntegrationType): Pick<PromptItem, 'readsStartOn'> => type === 'ai-agent' ? { readsStartOn: true } : {}

/**
 * What the questions of an AI agent say when its rows start with only the reads on: which rows start off, and where a row left off is
 * turned on later. The install question and the update question both say it, from here.
 */
export const READS_START_ON_WORDS = 'A row that only reads starts on; each that writes, changes a name or publishes starts off until you turn it on, here or later in the agent\'s entry under Integrations in Settings.'

/**
 * The line that says `READS_START_ON_WORDS`, led by a space to follow a sentence, when every integration of the question starts with only
 * its reads on and a row of one starts off; nothing otherwise, so a question with another type in it does not describe that type's rows wrongly.
 */
export function startsOffNote (list: readonly PromptItem[], rows: readonly PromptRow[], choices: readonly QuestionChoice[]): string {
  if (list.length === 0 || !list.every((item) => item.readsStartOn === true)) return ''
  const off = rows.some((row, at) => row.kind === 'use' && choices[at]?.fixed !== true && choices[at]?.on !== true)
  return off ? ` ${READS_START_ON_WORDS}` : ''
}

/** Where the files come from when no site offers them: a folder on this computer, which the question names in place of the site. */
export interface PromptSource {
  readonly kind: 'unpacked'
  /** The folder's path. */
  readonly folder: string
}

export interface PromptModel {
  /** The offering site's canonical origin. */
  readonly origin: string
  /** Set for files that no site offers (a folder loaded for testing): the question names the folder, and its first line says where the files are from. */
  readonly source?: PromptSource
  readonly score: SofteningAnswer
  readonly items: readonly PromptItem[]
  /** An AI agent is among the items and the person has AI agents switched off: adding it turns them on, and the question says so. */
  readonly turnsAgentsOn?: boolean
}

/** What one row stands for, by position: `choices[n]` is `rows[n]` and the choice id is `r<n>`. */
export type PromptRow =
  | { readonly kind: 'grant', readonly item: number, readonly grant: PlannedGrant }
  | { readonly kind: 'use', readonly item: number, readonly use: PlannedUse, readonly group: PlannedGroup | undefined }

export interface PromptContent {
  readonly question: QuestionSpec
  readonly rows: readonly PromptRow[]
  readonly items: readonly PromptItem[]
}

/** The daily budget the person set for one metered group of a code an integration uses. */
export interface GroupBudget {
  readonly code: string
  readonly group: string
  readonly dailyBudget: DailyBudget
}

/** What the person agreed to for one integration. */
export interface ItemAnswer {
  readonly id: string
  readonly grants: readonly IntegrationGrantItem[]
  readonly uses: readonly GrantedUse[]
  /** The daily budget of each metered group among `uses`, as the question settled it; absent for an integration with none. It is the browser's, kept with the grant, and not part of the integration's record. */
  readonly budgets?: readonly GroupBudget[]
}

export type PromptAnswer =
  | { readonly accepted: false }
  | { readonly accepted: true, readonly items: readonly ItemAnswer[] }

/** The noun a grant row of a type begins with, before the colon. */
const HEAD: Readonly<Partial<Record<IntegrationType, string>>> = {
  'web3-score': 'Web3 Score provider',
  search: 'Search engine',
  'name-resolution': 'Name resolver',
  'data-gathering': 'Data gatherer',
  'network-node': 'Network node'
}

const capitalised = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`
const lowered = (text: string): string => `${text.slice(0, 1).toLowerCase()}${text.slice(1)}`
const headOf = (type: IntegrationType): string => HEAD[type] ?? capitalised(typeWords(type))

const REQUIRED = 'Required'
const BACKGROUND = 'background'
/** A code longer than this does not fit beside a row's words, so the detail begins with it. */
const TAG_FITS = 40
const NOT_DESCRIBED = 'Nothing in this browser describes it yet.'

const answeredLine = (use: PlannedUse): string => {
  if (use.answeredBy.length === 0) return 'No provider yet. You can choose one after adding.'
  return `Answered by ${use.answeredBy.map((answerer) => `${answerer.name} (${answerer.where})`).join(', ')}`
}

function softeningOf (score: SofteningAnswer): { readonly enabled: boolean, readonly firstPriorityLevel4: boolean, readonly anyWarning: boolean } {
  return { enabled: true, firstPriorityLevel4: score.level === 4, anyWarning: (score.warnings ?? []).length > 0 }
}

interface Built {
  readonly row: PromptRow
  readonly choice: Omit<QuestionChoice, 'id'>
  readonly base: RiskLevel
  readonly shown: RiskLevel
}

type Softening = ReturnType<typeof softeningOf>

/** The line under a name resolver's grant: a site that may look up names is not asked again, so it says which sites will now be asked for which names. */
const reachLine = (namespaces: readonly string[]): string => `Sites already allowed to look up names will reach it for the endings it serves: ${endingsWords(namespaces)}.`

/** What a grant row says under its words: the line the plan gave it with (an Account's device and camera rows have theirs), for a name resolver's grant, the reach of the endings it serves. */
function detailOf (item: PromptItem, grant: PlannedGrant): string | undefined {
  const reach = item.type === 'name-resolution' && grant.id === item.type && item.namespaces !== undefined && item.namespaces.length > 0 ? reachLine(item.namespaces) : undefined
  const lines = [grant.detail, reach].filter((line): line is string => line !== undefined)
  return lines.length === 0 ? undefined : lines.join('\n')
}

/** The mark of a grant's row: a capability kind's is the kind's own, as a site's prompt draws it, and every other is drawn as the code it names. */
const iconOf = (grant: PlannedGrant): string => grant.capability ?? 'code-network'

function grantRow (item: PromptItem, index: number, grant: PlannedGrant, softening: Softening): Built {
  const detail = detailOf(item, grant)
  const base = riskLevelOf(grant.risk)
  const shown = shownRisk(base, softening)
  // The grants that are not about the type itself read as their own sentence.
  const own = grant.id === BACKGROUND || grant.id === SHARE_GRANT_ID || grant.own === true
  const message = own ? grant.words : `${headOf(item.type)}: ${lowered(grant.words)}`
  return {
    row: { kind: 'grant', item: index, grant },
    base,
    shown,
    choice: {
      icon: iconOf(grant),
      message,
      ...(detail === undefined ? {} : { detail }),
      risk: shown,
      ...(grant.optional ? (grant.startsOff === true ? {} : { on: true }) : { fixed: true, tag: REQUIRED })
    }
  }
}

/** The code of a module the way the tables of what a group sends out write it: no profile. */
function moduleCodeOf (code: string): string {
  const parsed = parseStandardCode(code)
  if (parsed === null) return code
  const { profile: _profile, ...rest } = parsed
  return formatStandardCode(rest)
}

/** The integration's own reason for using a code, as the last line under the first row of the code (`integrationSays`). Nothing for a use that gave none. */
const whyLine = (item: PromptItem, use: PlannedUse): string => use.why.trim() === '' ? '' : `\n${integrationSays(item.name, use.why)}`

function useRows (item: PromptItem, index: number, use: PlannedUse, softening: Softening): Built[] {
  const required = !use.optional
  const markOf = (group: PlannedGroup | undefined): Pick<QuestionChoice, 'fixed' | 'on' | 'tag'> => {
    if (required) return { fixed: true, tag: REQUIRED }
    const on = item.readsStartOn !== true || (group !== undefined && onlyReads(group))
    return { ...(on ? { on: true as const } : {}), ...(use.code.length <= TAG_FITS ? { tag: use.code } : {}) }
  }
  const codeLine = required || use.code.length > TAG_FITS ? `${use.code}\n` : ''
  if (!use.defined || use.groups.length === 0) {
    return [{
      row: { kind: 'use', item: index, use, group: undefined },
      base: 'medium',
      shown: 'medium',
      choice: { icon: 'code-network', message: `Uses ${use.code}, a standard this browser does not describe`, detail: `${codeLine}${NOT_DESCRIBED}${whyLine(item, use)}`, risk: 'medium', ...markOf(undefined) }
    }]
  }
  const title = item.titles[use.code] ?? use.code
  return use.groups.map((group, at): Built => {
    const base = riskLevelOf(group.risk)
    const shown = shownRisk(base, softening)
    // A group that can carry data out is named for what it can do; one that cannot is named for what it reads.
    const channel = use.flags.length === 0 || group.reach === 'free' ? undefined : CHANNEL_WORDS[`${moduleCodeOf(use.code)}.${group.id}`] ?? `Can send data out through ${use.code}`
    // An Account has one use, the transport its keys are reached through, and the first row of it says so.
    const transport = item.type === 'account' && at === 0 ? `Reaches its keys through ${use.code} (${title})` : undefined
    const message = transport ?? channel ?? `${title} (${group.id}) · answered by ${use.answeredBy[0]?.name ?? 'nothing yet'}`
    return {
      row: { kind: 'use', item: index, use, group },
      base,
      shown,
      choice: { icon: 'code-network', message, detail: `${codeLine}${group.words}\n${answeredLine(use)}${at === 0 ? whyLine(item, use) : ''}`, risk: shown, ...markOf(group), ...(group.meterUnit === undefined ? {} : { amount: budgetAmount(group.meterUnit, 'integration') }) }
    }
  })
}

/** The uses a rule refuses to an integration the question asks about, which it is added without: told on the question, since no row of it can be switched on. */
const leftOffFacts = (list: readonly PromptItem[]): string[] => list.flatMap((item) => (item.leftOff ?? []).map((words) => list.length === 1 ? words : `${item.name}: ${words}`))

/** How many rows the question for these items would have. */
function rowCount (list: readonly PromptItem[]): number {
  return list.reduce((sum, item) => sum + item.grants.length + item.uses.reduce((count, use) => count + (use.defined ? Math.max(1, use.groups.length) : 1), 0), 0)
}

/** Whether the question for `list` shows every row. A row past the limit would be dropped, and a dropped required row is a grant never shown. */
export const fits = (list: readonly PromptItem[]): boolean => rowCount(list) <= MAX_CHOICES

export const scoreFact = (score: SofteningAnswer): string => {
  const badge = score.badge
  if (badge === undefined || badge.level === null) return 'Web3 Score: Not rated'
  return `Web3 Score: L${String(badge.level)}${badge.by === undefined ? '' : ` by ${badge.by}`}`
}

const checkedFact = (list: readonly PromptItem[]): string | undefined => {
  const passed = list.reduce((sum, item) => sum + (item.conformance?.passed ?? 0), 0)
  return list.some((item) => item.conformance !== undefined) ? `Checked: ${String(passed)} ${passed === 1 ? 'test' : 'tests'} passed` : undefined
}

const connectionWords = (connection: ConnectionRating | 'not rated'): string => connection === 'not rated' ? 'Not rated' : `L${String(connection.level)} by ${connection.by}`

const connectionFact = (list: readonly PromptItem[]): string | undefined => {
  const rated = list.flatMap((item) => item.connection === undefined ? [] : [{ name: item.name, connection: item.connection }])
  if (rated.length === 0) return undefined
  const only = list.length === 1 ? rated[0] : undefined
  if (only !== undefined) return `Integration: ${connectionWords(only.connection)}`
  return `Integration: ${rated.map(({ name, connection }) => `${name} ${connectionWords(connection)}`).join(', ')}`
}

/** The question for `list`, which has to fit (`fits`). With several integrations, each row begins its detail with the name of the one it belongs to. */
export function describeInstall (model: PromptModel, list: readonly PromptItem[] = model.items): PromptContent {
  const display = formatOriginForDisplay(model.origin)
  const place = model.source === undefined ? display : unpackedPlaceOf(model.source.folder)
  const softening = softeningOf(model.score)
  const built = list.flatMap((item, index) => [
    ...item.grants.map((grant) => grantRow(item, index, grant, softening)),
    ...item.uses.flatMap((use) => useRows(item, index, use, softening))
  ])
  const single = list.length === 1 ? list[0] : undefined
  const checked = checkedFact(list)
  const connection = connectionFact(list)
  // The panel keeps the first MAX_FACTS: what a person decides on comes first, and the left-off uses, the one list a declaration can lengthen, after the ratings.
  const facts = [
    ...(model.source === undefined ? [] : [UNPACKED_SOURCE_FACT]),
    ...warningFacts(model.score.warnings ?? []),
    ...walletAndWebFacts(list),
    scoreFact(model.score),
    ...(checked === undefined ? [] : [checked]),
    ...(connection === undefined ? [] : [connection]),
    ...(built.some((entry) => entry.shown !== entry.base) ? [softenedLine(display, model.score.badge)] : []),
    ...leftOffFacts(list),
    ...(list.some((item) => item.uses.length > 0) ? [] : ['Uses from your browser: none'])
  ]
  const choices = built.map((entry, index): QuestionChoice => {
    const owner = list[entry.row.item]?.name
    const detail = single === undefined && owner !== undefined ? [owner, entry.choice.detail].filter((line): line is string => line !== undefined).join('\n') : entry.choice.detail
    return { id: `r${String(index)}`, ...entry.choice, ...(detail === undefined ? {} : { detail }) }
  })
  return {
    items: list,
    rows: built.map((entry) => entry.row),
    question: {
      kind: 'consent',
      origin: model.source === undefined ? display : unpackedOriginLine(model.source.folder),
      title: single === undefined ? `Add ${String(list.length)} integrations from ${place} to your browser?` : model.source === undefined ? `Add ${single.name} to your browser?` : `Add "${single.name}" from ${place} to your browser?`,
      message: `${single === undefined ? 'These will be used by your browser for every site.' : `${single.name} from ${place} will be used by your browser for every site.`}${model.turnsAgentsOn === true ? ` AI agents are off in your browser, and adding ${single === undefined ? 'an AI agent' : single.name} turns them on.` : ''}${startsOffNote(list, built.map((entry) => entry.row), choices)}`,
      choices,
      facts,
      ...(single?.icon === undefined ? {} : { icon: single.icon }),
      ...(model.score.badge === undefined ? {} : { badge: model.score.badge }),
      buttons: ['Cancel', 'Add to browser'],
      cancelId: CANCEL,
      guarded: [ADD_TO_BROWSER],
      // The button that adds needs a second press while a High or Severe row is on.
      doublePressWhenRisky: [ADD_TO_BROWSER],
      focus: 'dialog'
    }
  }
}

/**
 * What the person agreed to. A required row is always granted, an optional one only while its switch was left on, and
 * nothing at all unless 'Add to browser' was pressed: a way out of the panel answers nothing.
 */
export function readInstallAnswer (content: PromptContent, result: QuestionResult): PromptAnswer {
  try {
    return readAnswer(content, result)
  } catch {
    // A number that is no daily budget, which the panel never sends: nothing is added.
    return { accepted: false }
  }
}

function readAnswer (content: PromptContent, result: QuestionResult): PromptAnswer {
  if (result.clicked !== true || result.response !== ADD_TO_BROWSER) return { accepted: false }
  const chosen = new Set(result.chosen ?? [])
  const on = (index: number): boolean => chosen.has(`r${String(index)}`)
  return {
    accepted: true,
    items: content.items.map((item, position): ItemAnswer => {
      const rows = content.rows.flatMap((row, index) => row.item === position ? [{ row, index }] : [])
      const grants = item.grants.map((grant): IntegrationGrantItem => {
        const found = rows.find(({ row }) => row.kind === 'grant' && row.grant.id === grant.id)
        return { id: grant.id, risk: grant.risk, optional: grant.optional, on: !grant.optional || (found !== undefined && on(found.index)) }
      })
      const budgets: GroupBudget[] = []
      const uses = item.uses.flatMap((use): GrantedUse[] => {
        const allowed = rows.flatMap(({ row, index }) => row.kind === 'use' && row.use.code === use.code && row.group !== undefined && (!use.optional || on(index)) ? [{ id: row.group.id, metered: row.group.meterUnit !== undefined, index }] : [])
        for (const group of allowed) {
          // An empty box is no limit only on a row that was asked with one, and records nothing: an integration has no limit unless the person sets one. A panel that named no number leaves the group at the default.
          const mayBeEmpty = content.question.choices?.[group.index]?.amount?.emptyWords !== undefined
          const dailyBudget = group.metered ? askedBudget('integration', result.amounts, `r${String(group.index)}`, mayBeEmpty) : undefined
          if (dailyBudget !== undefined) budgets.push({ code: use.code, group: group.id, dailyBudget })
        }
        return allowed.length === 0 ? [] : [{ code: use.code, groups: allowed.map((group) => group.id) }]
      })
      return { id: item.id, grants, uses, ...(budgets.length === 0 ? {} : { budgets }) }
    })
  }
}
