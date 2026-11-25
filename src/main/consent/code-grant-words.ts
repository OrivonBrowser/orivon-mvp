// What the code-grant question says (`orivon.use`): a row per code and group, the words of each, who answers it,
// how risky it is at the level the person sees it, and what the answering side learns. Pure: what the registry and
// the providers know of a code is handed in, so the same plan reads the same whatever is installed, and the page
// that asked never sees any of it.
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
import type { CodeGrantPlan, PlanCode } from '../../broker/use-contracts.js'
import { warningFacts } from '../../trust/warning-words.js'
import { connectionLine } from '../standards/connection-levels.js'
import type { ConnectionRating } from '../standards/connection-levels.js'
import type { QuestionChoice, QuestionSpec } from '../shell/question/question-spec.js'
import { softenedLine } from './grant-level.js'
import { extensionsOnSiteLine } from './grant-prompt-extensions.js'
import { UNDESCRIBED_CODE_RISK } from '../../standards/risk-table.js'
import type { CodeGroupPair } from './code-row-pairs.js'
import { budgetAmount, throughAmount } from './daily-budget.js'
import type { BudgetHolder } from './daily-budget.js'
import { ALONE_ENDINGS_NOTE, ENDINGS_NOTE, endingsWords } from './name-endings.js'
import { RISK_ORDER, riskLevelOf, shownRisk } from './risk-scale.js'
import type { RiskLevel, SofteningFacts } from './risk-scale.js'
import type { SofteningAnswer } from './score-softening.js'
import { WEBSITE_WARNING_LEAD, WEBSITE_WARNING_NOTE, warnsWebsite, websiteWarningDetail } from './website-warning.js'

/** The icon a row wears: the network a code reads, the score it asks, or the storage it reaches. */
export type CodeIcon = 'code-network' | 'code-score' | 'code-storage'

/** The provider that would answer a group now, with its integration level (`../standards/connection-levels.ts`). */
export interface ProviderLine {
  readonly name: string
  /** Where it runs, as a bare phrase ("this computer"). */
  readonly where: string
  readonly connection: ConnectionRating | 'not rated'
}

/** A provider that answers a group of a code keyed by namespace, with the endings of the names it answers. */
export interface AnswererLine extends ProviderLine {
  /** The endings it serves as it declares them (".eth", or "*" for every other ending); undefined when it declares none and answers every ending. */
  readonly endings: readonly string[] | undefined
}

/** What the registry and the provider table say of one code, as far as the question needs it. */
export interface CodeFacts {
  /** The module's title ("Ethereum network"). */
  readonly title: string
  readonly icon: CodeIcon
  /** What the answering side learns from a call, per group. */
  readonly learns: Readonly<Record<string, string | undefined>>
  /** Who answers each group now, in the person's order; a group nothing answers has no entry. */
  readonly answeredBy: Readonly<Record<string, ProviderLine | undefined>>
  /** For a code keyed by namespace: every provider that answers each group, in the router's order, a group nothing answers having no entry. The router picks one by the ending of the name asked, so naming the first alone would understate who answers. Absent for any other code. */
  readonly answerers?: Readonly<Record<string, readonly AnswererLine[] | undefined>>
  /** For a code keyed by namespace: the groups whose calls only the first resolver of a name's ending answers, so that no other answers when it is down. */
  readonly firstAnswers?: Readonly<Record<string, true | undefined>>
  /** What a group can carry out of the page it is given to, in the install prompt's words, for the groups a site is told of; a group with no entry says nothing. */
  readonly sends?: Readonly<Record<string, string | undefined>>
  /** The unit a group is metered in, for a group that is; a group with no entry, or facts without this, carries no daily budget. */
  readonly meters?: Readonly<Record<string, string | undefined>>
  /** For a group that is not metered itself but is answered by an integration that spends a metered group: the first such group, for a site's question to put a box on. */
  readonly through?: Readonly<Record<string, ThroughFact | undefined>>
}

/** The metered group an integration that answers a group spends for the site, and what the question needs to say about it. */
export interface ThroughFact {
  /** The code of the module that defines the metered group, and the group. */
  readonly code: string
  readonly group: string
  readonly unit: string
  /** The integration's budget of that group, which the box starts from. */
  readonly holderBudget: DailyBudget
  /** The name the integration is installed under, as the person reads it in its row. */
  readonly name: string
}

/** Facts of a code a page may use, or undefined for one no module defines. */
export type FactsOf = (code: string) => CodeFacts | undefined

/** The code and group a row stands for; an unknown code has one row and no group. */
export interface CodeGrantRow {
  readonly code: string
  readonly group: string | undefined
  /** The other groups of other codes the row stands for, set when rows that told the person the same thing were folded into this one: switching the row decides every one of them. */
  readonly also?: readonly CodeGroupPair[]
  /** Set when the row carries a daily budget the person can change, which its choice's `amount` offers: the answer names it by the choice's id. */
  readonly budgeted?: true
  /** Set when the row's `amount` is what the site may use of this metered group through the integration that answers the row: a figure of its own, never the row's budget. */
  readonly through?: { readonly code: string, readonly group: string }
}

export interface CodeGrantContent {
  readonly title: string
  readonly message: string
  readonly choices: readonly QuestionChoice[]
  /** The code and group of each choice, by position: `choices[n]` is `rows[n]`, and the choice id is `r<n>`. */
  readonly rows: readonly CodeGrantRow[]
  /** Some row is shown lower than its table level because the asker's score allows it. */
  readonly softened: boolean
}

const UNKNOWN_DETAIL = 'Nothing answers it yet.'
const NO_PROVIDER_DETAIL = 'No provider yet. You can choose one after allowing.'
const UNKNOWN_RISK: RiskLevel = riskLevelOf(UNDESCRIBED_CODE_RISK)
const MESSAGE = 'Switch off anything you do not want it to use.'

/** The line that says who answers a group of a code and how the integration is rated, or that nobody does yet. */
export const providerDetail = (line: ProviderLine | undefined): string => {
  if (line === undefined) return NO_PROVIDER_DETAIL
  return `Answered by ${line.name} (${line.where}) · ${connectionLine(line.connection)}`
}

/** The line of one answerer of a code keyed by namespace: who it is, the endings it answers and how its integration is rated. */
const answererLine = (line: AnswererLine): string => `Answered by ${line.name} (${line.where}) for ${endingsWords(line.endings)} · ${connectionLine(line.connection)}`

/**
 * The lines that say who answers `group` of a code: every answerer with the endings it serves, then the note that the ending picks one, for a code keyed by
 * namespace that has any; the one line of `providerDetail` for every other code, and for a group nothing answers.
 */
export function answeredDetail (facts: Pick<CodeFacts, 'answeredBy' | 'answerers' | 'firstAnswers'>, group: string): string {
  const listed = facts.answerers?.[group]
  if (listed === undefined || listed.length === 0) return providerDetail(facts.answeredBy[group])
  return [...listed.map(answererLine), facts.firstAnswers?.[group] === true ? ALONE_ENDINGS_NOTE : ENDINGS_NOTE].join('\n')
}

/** Past this a code is cut when drawn as a row's tag, so the whole code is written at the head of the row's detail instead. */
const TAG_FITS = 40

const learnsLine = (learns: string | undefined): string => learns === undefined ? '' : `\nWhat it learns: ${learns}`
/** The tag of a row that covers several codes: the first code and how many more. */
export const coverTag = (codes: readonly string[]): string => `${codes[0] ?? ''} +${String(codes.length - 1)}`
/** The detail of a row that covers several codes: every code, the lines they share, then each distinct line of what they learn once, in the order of the codes. */
export const coverDetail = (codes: readonly string[], rest: string, learns: readonly string[]): string => `Covers ${codes.join(', ')}\n${rest}${learns.map(learnsLine).join('')}`
const sendsLine = (sends: string | undefined): string => sends === undefined ? '' : `${sends}\n`
const codeLine = (code: string): string => [...code].length > TAG_FITS ? `${code}\n` : ''

/** A row of one code, before rows that say the same thing are folded. */
interface RowItem {
  readonly row: CodeGrantRow
  readonly choice: Omit<QuestionChoice, 'id'>
  readonly softened: boolean
  /** The level the risk table gives the row, before any softening. */
  readonly base: RiskLevel
  /**
   * Set for a row that may fold into another: `key` is everything the row says apart from its code and what it learns (icon, words, who answers it), `rest` the
   * lines of its detail that follow the codes and precede what it learns, `learns` what each code it covers learns, each distinct line once, in the order of the
   * codes, and `pair` the group it stands for. A row with a daily budget, and the row of a code no module describes, have none.
   */
  readonly same?: { readonly key: string, readonly rest: string, readonly learns: readonly string[], readonly pair: CodeGroupPair }
}

/**
 * The words of the row for a code no module describes, when the code names the asking site as its definer: the site defines it, the browser holds no definition, so nothing
 * answers it, and what defines and answers it is adding what the site brings. A node the site runs for itself alone cannot, since a definition is added to the browser.
 */
function ownCodeWords (code: string, site: string): { message: string, detail: string } {
  return {
    message: `Use ${code}, a standard ${site} defines`,
    detail: `${codeLine(code)}Your browser does not hold ${site}'s definition of it, so nothing answers it yet.\nAdd the integrations ${site} brings to define and answer it: one that runs only for ${site} cannot.`
  }
}

/** The rows of one code still to be asked: its groups neither granted nor switched off this visit, or the one generic row when no module describes it. `definer` is the site, when the code is one it defines itself. */
function rowsOf (entry: PlanCode, facts: CodeFacts | undefined, softening: SofteningFacts, holder: BudgetHolder | undefined, definer?: string): RowItem[] {
  const groups = entry.groups.filter((candidate) => !candidate.alreadyGranted && candidate.declined !== true)
  if (!entry.known || facts === undefined) {
    const words = definer === undefined ? { message: `Use ${entry.code}, a standard this browser does not describe`, detail: `${codeLine(entry.code)}${UNKNOWN_DETAIL}` } : ownCodeWords(entry.code, definer)
    return [{
      row: { code: entry.code, group: undefined },
      choice: { icon: 'code-network', ...words, risk: UNKNOWN_RISK, tag: entry.code },
      softened: false,
      base: UNKNOWN_RISK
    }]
  }
  return groups.map((group) => {
    const base = riskLevelOf(group.risk)
    const risk = shownRisk(base, softening)
    const unit = holder === undefined ? undefined : facts.meters?.[group.id]
    // Only a site is asked what it may spend through an integration, and a group with a budget of its own has that box and no other.
    const via = holder === 'site' && unit === undefined ? facts.through?.[group.id] : undefined
    const amount = unit !== undefined && holder !== undefined ? budgetAmount(unit, holder) : via === undefined ? undefined : throughAmount(via.unit, via.holderBudget, via.name)
    const rest = `${sendsLine(facts.sends?.[group.id])}${answeredDetail(facts, group.id)}`
    const learns = facts.learns[group.id]
    return {
      row: { code: entry.code, group: group.id, ...(unit === undefined ? {} : { budgeted: true as const }), ...(via === undefined ? {} : { through: { code: via.code, group: via.group } }) },
      choice: { icon: facts.icon, message: group.words, detail: `${codeLine(entry.code)}${rest}${learnsLine(learns)}`, risk, tag: entry.code, ...(amount === undefined ? {} : { amount }) },
      softened: risk !== base,
      base,
      ...(amount === undefined ? { same: { key: `${facts.icon}\n${group.words}\n${rest}`, rest, learns: learns === undefined ? [] : [learns], pair: { code: entry.code, group: group.id } } } : {})
    }
  })
}

interface BuiltRow extends RowItem {
  /** The codes the row stands for, with what the registry says of each, the first being the row's own. */
  readonly parts: ReadonlyArray<{ readonly entry: PlanCode, readonly facts: CodeFacts | undefined }>
}

/**
 * Folds rows that tell the person the same thing into one: a row joins an earlier row of another code when the icon, the words and who answers it match
 * (`RowItem.same`). The folded row is the earlier one, shown at the higher risk of the two, its tag the first code and how many more it covers, and its
 * detail names every code, then the lines they share, then what each learns, every distinct line once, so nothing a version learns is hidden behind the words
 * of another. Two groups of one code never fold: the person could not tell which of them a switch means, but the code could.
 */
function foldSame (items: readonly BuiltRow[]): BuiltRow[] {
  const folded: BuiltRow[] = []
  for (const item of items) {
    const { same } = item
    const at = same === undefined ? -1 : folded.findIndex((held) => held.same?.key === same.key && held.parts.every((part) => part.entry.code !== item.row.code))
    const held = folded[at]
    if (same === undefined || held?.same === undefined) {
      folded.push(item)
      continue
    }
    const parts = [...held.parts, ...item.parts]
    const codes = parts.map((part) => part.entry.code)
    const riskier = RISK_ORDER[item.base] > RISK_ORDER[held.base] ? item : held
    const learns = [...new Set([...held.same.learns, ...same.learns])]
    folded[at] = {
      ...held,
      row: { ...held.row, also: [...held.row.also ?? [], same.pair] },
      choice: { ...held.choice, ...(riskier.choice.risk === undefined ? {} : { risk: riskier.choice.risk }), tag: coverTag(codes), detail: coverDetail(codes, held.same.rest, learns) },
      softened: riskier.softened,
      base: riskier.base,
      same: { ...held.same, learns },
      parts
    }
  }
  return folded
}

/** Every row still to be asked for `plan`, in the order asked: a declined code, a group already granted and a code with nothing left have none; rows that say the same thing are one. */
function builtRows (plan: CodeGrantPlan, factsOf: FactsOf, softening: SofteningFacts, holder: BudgetHolder | undefined, site?: string, definedBySite?: (code: string) => boolean): BuiltRow[] {
  const entries = plan.codes.filter((entry) => !entry.declined).map((entry) => ({ entry, facts: entry.known ? factsOf(entry.code) : undefined }))
  return foldSame(entries.flatMap(({ entry, facts }) => rowsOf(entry, facts, softening, holder, definedBySite?.(entry.code) === true ? site : undefined).map((item) => ({ ...item, parts: [{ entry, facts }] }))))
}

/**
 * The question for a plan: only what is still to be asked (a code declined, a group already granted and a code with nothing
 * left have no row), each row on to start with, the riskiest first by the table's own level. `softening` is the asker's facts, as `./grant-level.ts` reads them.
 * A row of a metered group carries the daily budget `holder` starts from, for the person to change, when `holder` is given; without it the row asks no number.
 * `definedBySite` says whether the asking site may define a code (it names the site as its definer): a code no module describes that it holds is worded as the site's own.
 */
export function describeCodeGrant (site: string, plan: CodeGrantPlan, factsOf: FactsOf, softening: SofteningFacts, holder?: BudgetHolder, definedBySite?: (code: string) => boolean): CodeGrantContent {
  // Broadest first, so the list's scroll never hides the row that matters most; among equals the page's order stands.
  const built = builtRows(plan, factsOf, softening, holder, site, definedBySite).sort((a, b) => RISK_ORDER[b.base] - RISK_ORDER[a.base])
  const parts = built.flatMap((item) => item.parts)
  const asked = new Set(parts.map((part) => part.entry.code))
  const titles = new Set(parts.flatMap((part) => part.facts === undefined ? [] : [part.facts.title]))
  const one = asked.size === 1
  const title = one
    ? `${site} wants to use ${titles.size === 1 ? `your ${[...titles][0] ?? ''}` : 'something from your browser'}`
    : `${site} wants to use things from your browser`
  return {
    title,
    message: MESSAGE,
    choices: built.map((item, index) => ({ id: `r${String(index)}`, ...item.choice, on: true })),
    rows: built.map((item) => item.row),
    softened: built.some((item) => item.softened)
  }
}

/** One group of a code a manifest declares, as the first-visit question draws it. */
export interface DeclaredCodeRow {
  readonly code: string
  readonly group: string
  /** Off to start with, like every row of that question; its id is `use<n>`, by position among the declared rows. */
  readonly choice: QuestionChoice
  readonly risk: RiskLevel
  readonly softened: boolean
  /** The other groups of other codes the row stands for (`CodeGrantRow.also`). */
  readonly also?: readonly CodeGroupPair[]
  /** Set when the row's number is a figure for a metered group the integration that answers it spends (`CodeGrantRow.through`). */
  readonly through?: { readonly code: string, readonly group: string }
}

/**
 * The rows the first-visit question adds for the codes a manifest declares: a row for each group of a code this browser
 * describes that is still to be asked, drawn as the code-grant question draws it (words, code, who answers it, what it
 * learns, risk) but off, since closing the question with nothing switched on grants nothing. A code nothing describes has
 * no group to switch, so it has no row. At most `room` rows: a row that does not fit is not drawn and so is not asked
 * for, and stays askable when the site calls `orivon.use`.
 */
export function describeDeclaredCodes (plan: CodeGrantPlan, factsOf: FactsOf, softening: SofteningFacts, room: number): readonly DeclaredCodeRow[] {
  const groups = builtRows(plan, factsOf, softening, 'site').flatMap((item) => item.row.group === undefined ? [] : [{ item, group: item.row.group }])
  return groups.slice(0, Math.max(0, room)).map(({ item, group }, index) => ({
    code: item.row.code,
    group,
    choice: { id: `use${String(index)}`, ...item.choice },
    risk: item.choice.risk ?? UNKNOWN_RISK,
    softened: item.softened,
    ...(item.row.also === undefined ? {} : { also: item.row.also }),
    ...(item.row.through === undefined ? {} : { through: item.row.through })
  }))
}

/** The buttons, by index: the answer a press stands for is `./code-grant-prompt.ts`'s. */
export const NOT_NOW = 0
export const ONLY_THIS_TIME = 1
export const ALLOW_ON_THIS_SITE = 2

/** What the wallet adds to the question of a wallet code (`../wallet/wallet-connect.ts`): the address the site would be given, the switch for an address of its own and the lists the address may come from. */
export interface WalletAdditions {
  readonly lines: readonly string[]
  readonly separateLabel: string
  readonly lists?: { readonly offers: ReadonlyArray<{ readonly id: string, readonly label: string, readonly address: string | null }>, readonly selected: string }
  /** The accounts that could answer, in place of the lists: each row names the account, where it is kept (the browser's words, never the account's) and the address it would give. */
  readonly accounts?: { readonly offers: ReadonlyArray<{ readonly id: string, readonly label: string, readonly where: string, readonly address: string | null }>, readonly selected: string }
}

const LISTS_HEADING = 'Addresses from'
const LISTS_NOTE = 'The address comes from the list picked above. It can be changed later in the site info.'
const ACCOUNTS_HEADING = 'Answered by'
const ACCOUNTS_NOTE = 'The address comes from the account picked above.'
const THIS_TIME_ONLY_NOTE = 'Orivon cannot tell which connections you switched off for this site, so the connection holds for this time only. An address you pick here is kept all the same. Wallet > Connections says why.'

/**
 * The question as the panel is asked it: the origin and the asker's score beside it, the rows, the lines under the message and the three
 * buttons. `display` is the origin as `./grant-prompt-origin.ts` formats it, and `extensions` the enabled extensions that reach the site.
 * A wallet code adds its address line, the switch for an address of its own and, when more than one list is on, the list to take it from.
 * With `thisTimeOnly`, which the prompt sets while what the person switched off for the asker is not known, no answer is remembered: the question has no
 * Allow on this site, and says why. With `website`, a question that asks for a group a website is warned about (`./website-warning.ts`) is drawn in the warning
 * style, leads its message with the words that say the page is an ordinary website, says what its code is and what the group lets it do, and needs a second press
 * on every button that grants.
 */
export function codeGrantQuestion (display: string, content: CodeGrantContent, softening: SofteningAnswer, extensions: readonly string[], wallet?: WalletAdditions, thisTimeOnly = false, website = false): QuestionSpec {
  const picked = wallet?.accounts
  const warnsSite = website && warnsWebsite(content.rows)
  const note = [warnsSite ? websiteWarningDetail(content.rows) : undefined, extensionsOnSiteLine(extensions), picked !== undefined ? ACCOUNTS_NOTE : wallet?.lists === undefined ? undefined : LISTS_NOTE, thisTimeOnly ? THIS_TIME_ONLY_NOTE : undefined].filter((line): line is string => line !== undefined)
  const detail = note.length === 0 ? undefined : note.join('\n')
  const facts = [...warningFacts(softening.warnings ?? []), ...(wallet?.lines ?? []), ...(content.softened ? [softenedLine(display, softening.badge)] : [])]
  return {
    kind: 'consent',
    origin: display,
    ...(warnsSite ? { warning: true } : {}),
    title: content.title,
    message: warnsSite ? `${WEBSITE_WARNING_LEAD} ${content.message}` : content.message,
    ...(detail === undefined ? {} : { detail }),
    choices: content.choices,
    ...(facts.length === 0 ? {} : { facts }),
    ...(softening.badge === undefined ? {} : { badge: softening.badge }),
    ...(wallet === undefined ? {} : { checkboxLabel: wallet.separateLabel }),
    ...(picked !== undefined
      ? { optionsLabel: ACCOUNTS_HEADING, options: picked.offers.map((offer, index) => ({ id: offer.id, message: index === 0 ? `${offer.label} (default)` : offer.label, detail: offer.address === null ? offer.where : `${offer.where} · ${offer.address}`, selected: offer.id === picked.selected })) }
      : wallet?.lists === undefined ? {} : { optionsLabel: LISTS_HEADING, options: wallet.lists.offers.map((offer, index) => ({ id: offer.id, message: index === 0 ? `${offer.label} (default)` : offer.label, ...(offer.address === null ? {} : { detail: offer.address }), selected: offer.id === wallet.lists?.selected })) }),
    buttons: thisTimeOnly ? ['Not now', 'Only this time'] : ['Not now', 'Only this time', 'Allow on this site'],
    cancelId: NOT_NOW,
    guarded: thisTimeOnly ? [ONLY_THIS_TIME] : [ONLY_THIS_TIME, ALLOW_ON_THIS_SITE],
    // Every granting button needs a second press while a High or Severe row is on.
    doublePressWhenRisky: thisTimeOnly ? [ONLY_THIS_TIME] : [ONLY_THIS_TIME, ALLOW_ON_THIS_SITE],
    // Every granting button needs one for a website that asks for a warned group, whatever the row's level.
    ...(warnsSite ? { doublePress: thisTimeOnly ? [ONLY_THIS_TIME] : [ONLY_THIS_TIME, ALLOW_ON_THIS_SITE], doublePressNote: WEBSITE_WARNING_NOTE } : {}),
    focus: 'dialog'
  }
}
