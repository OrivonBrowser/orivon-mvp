// The question a site's spent daily limit puts to the person, as data: who has used how much, what happens next, and the two answers (keep the limit, or
// raise it by a number the person may change). Pure, so a unit test reads the words and the bounds without a window. The tab, the answer and the change
// are `./site-limit-question.ts`'s.
import type { SpentBudget } from '../../../broker/use-contracts.js'
import { MAX_DAILY_BUDGET } from '../../../broker/grants/code-grant-storage.js'
import { fitName, groupedNumber } from '../../consent/daily-budget.js'
import { WEBSITE_CODE_LINE, WEBSITE_WARNING_LEAD, websiteWarningDetail } from '../../consent/website-warning.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'

/** The buttons, left to right: keeping the limit is first and what Escape answers. */
export const KEEP_LIMIT = 0
export const RAISE_LIMIT = 1

/** The id of the one row, which holds the number the raise sets. */
export const LIMIT_ROW = 'limit'

/** The room an integration's name has in a line that names it. */
const NAME_ROOM = 40

/** What the module says of the group that is metered, as the question words it. */
export interface MeteredWords {
  /** The module's title ("AI model"). */
  readonly title: string
  /** What the group lets a site do ("Use your AI model"). */
  readonly words: string
  /** What the budget is counted in ("tokens"). */
  readonly unit: string
}

export interface SiteLimitInput {
  readonly spent: SpentBudget
  readonly metered: MeteredWords
  /** The site as the question draws its origin. */
  readonly site: string
  /** The name of the integration the figure is held through, for a figure of that kind. */
  readonly integration?: string | undefined
  /** An ordinary website that holds the grant, not a Web3site: the question is drawn in the warning style when its group is one a website is warned about. */
  readonly website: boolean
}

/** The line above the buttons of a question about a website: why the raise needs a second press. */
const WEBSITE_RAISE_NOTE = 'Press Raise the limit twice: Orivon cannot check the code of this page.'

/** The floor the new limit may not go under: what the site has used, which is what it must pass to get anywhere, and never below the limit it reached. */
export const floorOf = (spent: SpentBudget): number => Math.max(spent.budget, spent.used)

/** Whether the limit can be raised at all: there is a whole daily limit above what the site used. */
export const canRaise = (spent: SpentBudget): boolean => floorOf(spent) < MAX_DAILY_BUDGET

/** What the number box starts at: twice the figure reached, never past the largest limit there is. */
export const proposedLimit = (spent: SpentBudget): number => Math.min(MAX_DAILY_BUDGET, floorOf(spent) * 2)

/**
 * The question: the site, that it used today's limit of N tokens of the person's AI model, what that stops, and a box that starts at twice the limit.
 * Keep the limit leaves it as it is, and is what Escape and a closed tab answer. A call that waits is told nothing of the words: they are the person's.
 */
export function siteLimitQuestion ({ spent, metered, site, integration, website }: SiteLimitInput): QuestionSpec {
  const limit = `${groupedNumber(spent.budget)} ${metered.unit}`
  const through = spent.kind === 'through' && integration !== undefined ? ` through ${fitName(integration, NAME_ROOM)}` : ''
  const warns = website && websiteWarningDetail([{ code: spent.code, group: spent.group }]) !== ''
  const lines = [
    'It can do no more of this today unless you raise the limit.',
    'The call it just made is waiting for your answer. If you keep the limit, it is refused.',
    ...(warns ? [WEBSITE_CODE_LINE] : [])
  ]
  const message = `${site} has used today's limit of ${limit} of your ${metered.title}${through}.`
  return {
    kind: 'confirm',
    origin: site,
    title: 'A site reached its daily limit',
    message: warns ? `${WEBSITE_WARNING_LEAD} ${message}` : message,
    detail: lines.join('\n'),
    ...(warns ? { warning: true } : {}),
    choices: [{
      id: LIMIT_ROW,
      icon: 'code-network',
      message: metered.words,
      fixed: true,
      amount: { value: proposedLimit(spent), min: floorOf(spent) + 1, max: MAX_DAILY_BUDGET, before: 'New limit', after: `${metered.unit} a day` }
    }],
    buttons: ['Keep the limit', 'Raise the limit'],
    cancelId: KEEP_LIMIT,
    guarded: [RAISE_LIMIT],
    ...(warns ? { doublePress: [RAISE_LIMIT], doublePressNote: WEBSITE_RAISE_NOTE } : {}),
    link: 'Open this site in Settings',
    focus: 'dialog'
  }
}
