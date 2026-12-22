// The switches of the built-in agent's uses in its entry. The agent is no install: its uses are what the person answered at its first question, so a use they declined is not in its record,
// and each use is judged alone, as the uses of a row the browser ships are. An installed integration is judged as its install is (`entry-use-groups-detail.test.ts`).
import { describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { AGENT_DECLARATION, AGENT_DECLARATION_ID, AGENT_ORIGIN, AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { DetailReply } from '../entry-commands.js'
import { entryCommands } from '../entry-commands.js'
import type { DetailFacts } from '../entry-detail.js'
import { createIntegrationsService } from '../integrations-service.js'
import { judgeUses } from '../left-off-uses.js'
import { plannedUses } from '../planned-uses.js'
import { installReachRefusals } from '../reach-checks.js'
import { useGroupSettings } from '../use-groups.js'
import { builtIn, grantFor, profile } from './support.js'

const PRINCIPAL = integrationPrincipal(AGENT_ORIGIN, AGENT_DECLARATION_ID) ?? ''
const MODEL = 'LLM_0_1'
const NAMES = 'NAMES_0_2'
/** The group of the names code that reaches an Account. */
const MANAGE = 'manage'

function agentRig () {
  const standardsRegistry = createStandardRegistry([...OFFICIAL_MODULES])
  const standards = { view: standardsRegistry.asView() }
  const ledger = new CodeGrantLedger({ now: () => 1000 })
  const use = createUseCapability({ ledger, standards: standardsRegistry, now: () => 1000, canonical: (origin) => origin, meter: new MeterLedger({ now: () => 1000 }) })
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('orivon-agent', 'ai-agent', 'ai-agent', { hosted: { origin: AGENT_ORIGIN, declaration: AGENT_DECLARATION, declarationHash: declarationHashOf(AGENT_DECLARATION) } })])
  // The person allowed the model at the first question and declined every other use: the record holds the model alone.
  service.grants.put(grantFor(AGENT_DECLARATION, AGENT_ORIGIN, { grants: [], uses: [{ code: MODEL, groups: [] }] }))
  const facts: DetailFacts = { titleOf: () => undefined, healthOf: () => ({ status: 'working' }), connectionOf: async () => 'not rated', siteGrants: () => [], restarts: new Map(), useGroups: useGroupSettings(standards, () => ({ use })) }
  return { service, use, standards, commands: entryCommands(service, facts, () => {}), planned: plannedUses(AGENT_DECLARATION, standards) }
}

describe('the switches of the built-in agent\'s uses', () => {
  it('are judged apart from an install of the agent, which would leave its names use off beside what it may send out', () => {
    const { planned, standards } = agentRig()
    const together = judgeUses(AGENT_DECLARATION, planned, (considered) => installReachRefusals(AGENT_DECLARATION, considered, standards.view)).leftOff.map((left) => left.code)
    expect(together).toContain(NAMES)
  })

  it('let the person turn on a use they declined at the first question, whichever rule an install of the agent would meet', async () => {
    const { commands, use } = agentRig()
    const before = await commands.entry(AGENT_ROW_ID) as Extract<DetailReply, { entry: unknown }>
    const row = before.entry.uses.find((each) => each.code === NAMES)?.groups?.find((each) => each.id === MANAGE)
    expect(row).toMatchObject({ on: false, switchable: true })
    expect(row?.leftOff).toBeUndefined()
    expect(commands.setUseGroup(AGENT_ROW_ID, NAMES, MANAGE, true)).toEqual({ ok: true })
    expect(use.handleForPrincipal(PRINCIPAL, NAMES, { provided: true })?.functions.length).toBeGreaterThan(0)
  })
})
