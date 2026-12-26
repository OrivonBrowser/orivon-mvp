// The rows of "Uses from your browser" for one declaration: each code it calls, the groups of it the person would grant,
// whether a group can carry data out, and who answers the code now. Read from the standards the browser holds today.
import { quotedWords } from '../../trust/quoted-words.js'
import type { Integration, StandardCode } from '../../contracts/index.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { AGENT_FLOORS } from '../../standards/floors.js'
import type { Section } from '../../standards/floors.js'
import { answersGroup } from '../standards/standard-router.js'
import type { ProviderTable } from '../standards/standard-router.js'
import { CHANNEL_WORDS, OFFICIAL_FUNCTION_REACH, REACH_CLASS_BY_TYPE, isOfficialModule } from './reach-tables.js'
import type { Reach } from './reach-tables.js'

/** What the plan reads the browser's standards through. Both halves are on `ctx.standards`. */
export interface StandardsRead {
  readonly view: StandardRegistryView
  readonly providers?: ProviderTable | undefined
}

/** `unclassified`: the browser has no verdict on what the group sends out, because its code is not Orivon's own or the function is not listed. */
export type UseReach = Reach | 'unclassified'

export interface PlannedGroup {
  readonly id: string
  readonly words: string
  readonly risk: number
  readonly section: Section
  readonly reach: UseReach
  /** The unit the group is metered in, when it is: a grant of it carries a daily budget, which the install question asks. */
  readonly meterUnit?: string
}

export interface Answerer {
  readonly id: string
  readonly name: string
  readonly where: string
}

export interface PlannedUse {
  readonly code: StandardCode
  readonly optional: boolean
  readonly why: string
  /** The browser holds a definition of the code. Without one there are no groups to grant. */
  readonly defined: boolean
  /** The definition is one Orivon ships. */
  readonly official: boolean
  /** The code can reach keys, addresses, an Account or payments. */
  readonly reachesKeys: boolean
  /** The groups of the code the person grants, without those only the browser uses. */
  readonly groups: readonly PlannedGroup[]
  /** What the prompt names when a logic integration can send data out through the code; empty for a use that cannot. */
  readonly flags: readonly string[]
  /** Who answers the code now, in the person's order. */
  readonly answeredBy: readonly Answerer[]
}

/**
 * An integration's own reason for a row of the install and update questions, led by its name and quoted, so it never reads as the browser's
 * words. One form for a code's use and a server's need. The declaration's text has been read as one clean line (`loader/manifest/integrations.ts`)
 * and the question cleans it again with the rest of the row (`cleanText`). Empty for a reason that is blank.
 */
export const integrationSays = (name: string, why: string): string => why.trim() === '' ? '' : `${name} says: ${quotedWords(why)}`

/**
 * Whether a group only reads. The core asks nothing of an AI agent that calls a group of such a section (`AGENT_FLOORS` is `free`: it does not
 * write, share, spend or reach an Account), and the functions of the group are known to put nothing on a network. A read that can send what it
 * read out (`sends`) still only reads; a group the browser has no verdict on is not known to.
 */
export function onlyReads (group: Pick<PlannedGroup, 'section' | 'reach'>): boolean {
  return AGENT_FLOORS[group.section] === 'free' && (group.reach === 'free' || group.reach === 'sends')
}

/** The sections whose groups reach the person's keys, addresses or payments. */
export const KEY_SECTIONS: ReadonlySet<Section> = new Set<Section>(['addresses', 'account', 'payments'])

function reachOfGroup (view: StandardRegistryView, code: StandardCode, groupId: string): UseReach {
  const module = view.lookup(code)
  if (module === null || !isOfficialModule(module)) return 'unclassified'
  const functions = view.functionsFor(code, [groupId])
  const verdicts = functions.map((name) => OFFICIAL_FUNCTION_REACH[`${module.code}.${name}`])
  if (functions.length === 0 || verdicts.some((verdict) => verdict === undefined)) return 'unclassified'
  if (module.groups[groupId]?.section === 'write' || verdicts.includes('writes')) return 'writes'
  return verdicts.includes('sends') ? 'sends' : 'free'
}

function reachesKeys (view: StandardRegistryView, code: StandardCode, groups: readonly PlannedGroup[]): boolean {
  const module = view.lookup(code)
  if (module === null) return false
  if (module.kind === 'crypto' || groups.some((group) => KEY_SECTIONS.has(group.section))) return true
  return view.functionsFor(code, groups.map((group) => group.id)).some((name) => module.functions[name]?.effect === 'account')
}

function flagsOf (code: StandardCode, moduleCode: string | undefined, groups: readonly PlannedGroup[], defined: boolean): readonly string[] {
  const unknown = `Can send data out through ${code}`
  if (!defined) return [unknown]
  const words = groups.filter((group) => group.reach !== 'free').map((group) => CHANNEL_WORDS[`${moduleCode ?? ''}.${group.id}`] ?? unknown)
  return [...new Set(words)]
}

/** Who answers the code now, as the router picks: the browser for a code or group it answers itself, else the providers in the person's order. */
function answerersOf (view: StandardRegistryView, providers: ProviderTable | undefined, moduleCode: string, code: StandardCode, groups: readonly PlannedGroup[]): readonly Answerer[] {
  if (providers === undefined) return []
  const ids = groups.length === 0 ? [undefined] : groups.map((group) => group.id)
  const rows = ids.flatMap((group) => {
    const table = view.isCoreAnswered(code, group) ? providers.coreFor(moduleCode) : providers.providersFor(moduleCode)
    return group === undefined ? table : table.filter((provider) => answersGroup(provider, moduleCode, group))
  })
  const seen = new Set<string>()
  return rows.filter(({ id }) => !seen.has(id) && seen.add(id)).map(({ id, name, where }) => ({ id, name, where }))
}

export function plannedUses (declaration: Integration, standards: StandardsRead): readonly PlannedUse[] {
  const { view, providers } = standards
  const logic = REACH_CLASS_BY_TYPE[declaration.type] === 'logic'
  return (declaration.uses ?? []).map((use) => {
    const described = view.describe(use.code)
    const module = view.lookup(use.code)
    const groups = (described?.groups ?? []).filter((group) => !group.browserOnly || described?.openToIntegrations === true).map((group): PlannedGroup =>
      {
      const unit = view.meterOf(use.code, group.id)?.unit
      return { id: group.id, words: group.words, risk: group.risk, section: group.section, reach: reachOfGroup(view, use.code, group.id), ...(unit === undefined ? {} : { meterUnit: unit }) }
    })
    const defined = module !== null
    return {
      code: use.code,
      optional: use.optional === true,
      why: use.why,
      defined,
      official: module !== null && isOfficialModule(module),
      reachesKeys: reachesKeys(view, use.code, groups),
      groups,
      flags: logic ? flagsOf(use.code, module?.code, groups, defined) : [],
      answeredBy: module === null ? [] : answerersOf(view, providers, module.code, use.code, groups)
    }
  })
}
