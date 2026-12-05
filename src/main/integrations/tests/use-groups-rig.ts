// What the specs of the groups of a code share: the integrations service over a fresh profile, the standards registry the install question
// and the broker both read, and a real broker `use` over a real ledger, so a change of a group is proved against what the broker then answers.
import { expect } from 'vitest'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import type { CodeGrantStorage } from '../../../broker/grants/code-grant-storage.js'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { BrokerUseMethods, CodeGrantAnswer } from '../../../broker/use-contracts.js'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import { entryCommands } from '../entry-commands.js'
import type { EntryCommands } from '../entry-commands.js'
import type { DetailFacts } from '../entry-detail.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { StandardsRead } from '../planned-uses.js'
import { useGroupSettings } from '../use-groups.js'
import { ORIGIN, builtIn, grantFor, installed, nodeDeclaration, profile } from './support.js'

/** A metered group `spend` (read), a group `publish` that writes, and `inside`, which only the browser uses. */
export const TOKENS = 'TOKENS_0_1@tokens.eth'
/** `read` and `broadcast`: the groups of a code an integration cannot do without. */
export const CHAIN = 'BTC_NET_0_1'
/** A code whose one group reaches an Account, which an integration that declares a connection never gets. */
export const KEYS = 'KEYS_0_1@keys.eth'

export const AGENT_ID = `${ORIGIN}#assistant`
export const AGENT = integrationPrincipal(ORIGIN, 'assistant') ?? ''
export const SITE = 'https://reader.example'

function tokens (): StandardModule {
  const module = meteredModuleJson()
  module.groups.publish = { words: 'Publish a prompt', risk: 5, section: 'write', learns: 'the prompt', privacy: 'the prompt leaves this computer' }
  module.functions.publish = { group: 'publish', args: [], result: { kind: 'integer', min: 0, max: 10 }, deadlineMs: 5000, effect: 'network' }
  module.groups.inside = { words: 'Count tokens for the browser', risk: 2, section: 'read', learns: 'the prompt', privacy: 'nothing leaves this computer', browserOnly: true }
  module.functions.inside = { group: 'inside', args: [], result: { kind: 'integer', min: 0, max: 10 }, deadlineMs: 5000, effect: 'none' }
  return module as StandardModule
}

function keys (): StandardModule {
  const { profiles: _profiles, ...base } = moduleJson()
  return {
    ...base,
    code: KEYS,
    title: 'Keys',
    groups: { sign: { ...base.groups.read, words: 'Sign with your keys', risk: 9, section: 'account' } },
    functions: { sign: { ...base.functions.getBlockHeight, group: 'sign', effect: 'account' } },
    behaviour: { text: 'sign answers.', vectors: [] }
  } as unknown as StandardModule
}

/** An integration that has the network, since it declares a socket kind, and may do without the groups of `TOKENS` and `KEYS`, and cannot do without those of `CHAIN`. */
export const ASSISTANT: Integration = {
  ...nodeDeclaration('assistant', ['ASSIST_0_1']),
  capabilities: { net: { https: { connect: ['assistant.example:443'] } } },
  uses: [
    { code: CHAIN, why: 'It reads the chain.' },
    { code: TOKENS, optional: true, why: 'It spends tokens and may publish.' },
    { code: KEYS, optional: true, why: 'It signs.' }
  ]
}

export const registry = (): ReturnType<typeof createStandardRegistry> => createStandardRegistry([...OFFICIAL_MODULES, moduleJson() as StandardModule, tokens(), keys()])

export const answer = (code: string, groups: string[], budgets?: Record<string, number>): CodeGrantAnswer =>
  ({ decision: 'remembered', groups: [{ code, groups, ...(budgets === undefined ? {} : { budgets }) }] })

export interface Rig {
  readonly service: IntegrationsService
  readonly use: BrokerUseMethods
  readonly ledger: CodeGrantLedger
  readonly standards: StandardsRead
  readonly commands: EntryCommands
  readonly facts: DetailFacts
  readonly log: string[]
  readonly userData: string
  readonly record: () => IntegrationGrant | undefined
}

export interface RigOptions {
  /** Wraps the real broker's `use`, to make a door fail. */
  readonly wrap?: (use: BrokerUseMethods) => BrokerUseMethods
  readonly userData?: string
  /** The declaration the row is installed with; absent, `ASSISTANT`. */
  readonly declaration?: Integration
  readonly revocationOf?: DetailFacts['revocationOf']
  /** The file the broker's code grants are written to; absent, they are held in memory. */
  readonly storage?: CodeGrantStorage
}

/** The assistant installed with `groups` of `TOKENS` held (a budget on `spend`, and part of it used), the whole of `CHAIN`, and nothing of `KEYS`. */
export function assistantRig (groups: readonly string[] = ['spend'], options: RigOptions = {}): Rig {
  const userData = options.userData ?? profile()
  const declaration = options.declaration ?? ASSISTANT
  const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  service.seedBuiltIns([builtIn('chain', 'network-node', CHAIN, { provides: [CHAIN] })])
  expect(service.install(installed(declaration, 'ASSIST_0_1')).ok).toBe(true)
  const standardsRegistry = registry()
  const standards: StandardsRead = { view: standardsRegistry.asView() }
  const meter = new MeterLedger({ now: () => 1000 })
  const ledger = new CodeGrantLedger({ now: () => 1000, onForget: (principal) => { meter.forget(principal) }, ...(options.storage === undefined ? {} : { storage: options.storage }) })
  const real = createUseCapability({ ledger, standards: standardsRegistry, now: () => 1000, canonical: (origin) => origin, meter })
  const use = options.wrap === undefined ? real : options.wrap(real)
  real.grantPrincipal(AGENT, real.plan(ORIGIN, [CHAIN, TOKENS]), { decision: 'remembered', groups: [{ code: CHAIN, groups: ['read', 'broadcast'] }, { code: TOKENS, groups, budgets: { spend: 5000 } }] }, { askedAtInstall: true })
  if (groups.includes('spend')) real.budgets.open(AGENT, TOKENS, 'spend').count(1200)
  service.grants.put(grantFor(declaration, ORIGIN, {
    grants: [],
    uses: [{ code: CHAIN, groups: ['read', 'broadcast'] }, ...(groups.length === 0 ? [] : [{ code: TOKENS, groups: [...groups] }])],
    providerOverrides: { [CHAIN]: 'builtin:chain' }
  }))
  const log: string[] = []
  const facts: DetailFacts = {
    titleOf: (code) => standards.view.describe(code)?.title,
    healthOf: () => ({ status: 'working' }),
    connectionOf: async () => 'not rated',
    siteGrants: () => [],
    restarts: new Map(),
    useGroups: useGroupSettings(standards, () => ({ use })),
    ...(options.revocationOf === undefined ? {} : { revocationOf: options.revocationOf })
  }
  const commands = entryCommands(service, facts, (message) => { log.push(message) })
  return { service, use, ledger, standards, commands, facts, log, userData, record: () => service.grants.get(AGENT) }
}
