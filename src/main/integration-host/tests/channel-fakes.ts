// A channel over the broker's real use capability, ledger and router, with a fake document on the other end of the port.
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { fail } from '../../../broker/errors.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { moduleCodeOf } from '../../../broker/policy/standard-code.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { ACCOUNT_CODE } from '../../../integrations/dependency-graph.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import type { StandardSwitch } from '../../../broker/use-contracts.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, ProviderContext, StandardRouter } from '../../standards/standard-router.js'
import { createChannel } from '../channel.js'
import { functionGroups } from '../channel-groups.js'
import type { ChannelDeps, IntegrationChannel } from '../channel.js'

export const SITE = 'https://bisq.eth'
export const OTHER_SITE = 'https://other.example'
export const NET = 'BTC_NET_0_1'
export const ETH = 'ETH_NET_0_1'
export const NODE = integrationPrincipal('https://node.example', 'node') ?? ''
export const OTHER_NODE = integrationPrincipal('https://node.example', 'other') ?? ''

/** What the router handed a provider, with whom the chain serves as only the router can tell. */
export interface Seen { readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly context: ProviderContext, readonly parties: { caller: string, onBehalfOf?: string, sender?: number, tunnel?: string } | undefined }

export interface Rig {
  readonly channel: IntegrationChannel
  readonly router: StandardRouter
  readonly sent: ToIntegration[]
  readonly strikes: string[]
  /** The lines the channel wrote to the log about a call that failed. */
  readonly logged: string[]
  /** The level of each line of `logged`: `warn` unless the channel said it is ordinary news. */
  readonly levels: string[]
  /** The failure of each ending of the component's background instance the document reported (undefined: it returned). */
  readonly backgroundEnds: Array<string | undefined>
  /** The code and the functions each `lacks` message the document sent named. */
  readonly lacks: Array<{ readonly code: string, readonly missing: readonly string[] }>
  /** What the document said of how the integration stands, as the channel passed it on. */
  readonly conditions: Array<{ readonly id: string, readonly words: string | undefined, readonly standing?: true }>
  readonly facts: Array<{ readonly facts: unknown, readonly detail: unknown }>
  readonly seen: Seen[]
  readonly use: ReturnType<typeof createUseCapability>
  readonly ledger: CodeGrantLedger
  /** Replaces what the provider of BTC_NET_0_1 answers. */
  answerWith: (answer: (fn: string, args: readonly unknown[], context: ProviderContext) => unknown) => void
}

const canonical = (origin: string): string => {
  if (origin.includes('#') || origin.startsWith('integration:') || origin.startsWith('internal:')) throw fail('internal', 'not an origin')
  return origin
}

export interface RigOptions {
  readonly principal?: string
  /** The host is the one an install tests the integration with. */
  readonly installCheck?: true
  /** The channel serves a private session (`ChannelDeps.privateSession`). */
  readonly privateSession?: true
  readonly granted?: boolean
  readonly declared?: ChannelDeps['declared']
  readonly provideWaitMs?: number
  readonly connected?: Promise<unknown>
  readonly provide?: boolean
  /** Takes what the channel posts to the document, in place of keeping it in `sent`. */
  readonly send?: ChannelDeps['send']
  /** Also defines, grants and lets the integration use the official ETH_NET_0_1, which the double provider answers as well. */
  readonly eth?: boolean
  /** The Account's door for a site's own integration; the integration then declares the Account among what it uses, and the Account's module is defined. */
  readonly account?: ChannelDeps['account']
  /** The floors of an AI agent: the host is an agent's. */
  readonly agent?: ChannelDeps['agent']
  /** The person's switch on each standard, which a test turns: absent, every standard is on. */
  readonly standardSwitch?: StandardSwitch
  /** The channel is given the groups of each code, so a document may leave a whole group out: BTC_NET_0_1 has `read` and `broadcast`. */
  readonly groups?: true
  /** The route of the instance the host is: its calls on its own behalf carry it as their tunnel. */
  readonly route?: ChannelDeps['route']
  /** The host answers names (`ChannelDeps.answersOnCallRoute`). */
  readonly answersOnCallRoute?: true
  /** The host is a network node and the route of the nodes setting is read through this (`ChannelDeps.nodeRoute`). */
  readonly nodeRoute?: ChannelDeps['nodeRoute']
  /** The module that defines BTC_NET_0_1, in place of the plain one; `streamModuleJson()` adds `watchBlocks`, a function that streams its result. */
  readonly module?: Record<string, any>
}

export function rig (options: RigOptions = {}): Rig {
  const principal = options.principal ?? NODE
  const ledger = new CodeGrantLedger({ now: () => Date.now() })
  const codes = options.eth === true ? [NET, ETH] : [NET]
  const eth = OFFICIAL_MODULES.find((module) => module.code === ETH)
  const accountModule = OFFICIAL_MODULES.find((module) => module.code === ACCOUNT_CODE)
  const registry = createStandardRegistry([(options.module ?? moduleJson()) as StandardModule, ...(options.eth === true && eth !== undefined ? [eth] : []), ...(options.account !== undefined && accountModule !== undefined ? [accountModule] : [])])
  const view = registry.asView()
  const use = createUseCapability({ ledger, standards: view, ...(options.standardSwitch === undefined ? {} : { standardSwitch: options.standardSwitch }), now: () => Date.now(), canonical })
  if (options.granted !== false) use.grantPrincipal(principal, use.plan(SITE, codes), { decision: 'remembered', groups: codes.map((code) => ({ code, groups: ['read'] })) })
  const seen: Seen[] = []
  let answer: (fn: string, args: readonly unknown[], context: ProviderContext) => unknown = () => 7
  let router: StandardRouter | undefined
  const provider: CodeProvider = {
    id: 'double', name: 'double', where: 'here', codes, servesTunnel: true,
    call: async (code, fn, args, context) => {
      seen.push({ code, fn, args, context, parties: router?.partiesOf(context) })
      return answer(fn, args, context)
    }
  }
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now(), confirmEach: () => async () => 'go' })
  const sent: ToIntegration[] = []
  const strikes: string[] = []
  const logged: string[] = []
  const levels: string[] = []
  const backgroundEnds: Array<string | undefined> = []
  const lacks: Rig['lacks'] = []
  const conditions: Rig['conditions'] = []
  const facts: Rig['facts'] = []
  const channel = createChannel({
    principal,
    ...(options.route === undefined ? {} : { route: options.route }),
    ...(options.answersOnCallRoute === true ? { answersOnCallRoute: true as const } : {}),
    ...(options.nodeRoute === undefined ? {} : { nodeRoute: options.nodeRoute }),
    send: options.send ?? ((message) => { sent.push(message) }),
    router: router.forBroker,
    doors: {
      handleFor: (code, handleOptions) => use.handleForPrincipal(principal, code, handleOptions),
      authorize: (code, fn, args, chainRoot) => use.authorizePrincipal(principal, code, fn, args, chainRoot),
      checkResult: (code, fn, value) => use.checkResult(code, fn, value),
      standardOff: (code) => use.standardOff(code),
      requireStandardOn: (code) => { use.requireStandardOn(code) }
    },
    declared: options.declared ?? { provides: [NET], uses: options.account === undefined ? codes : [...codes, ACCOUNT_CODE] },
    functionsOf: (code) => view.functionsFor(code),
    ...(options.groups === true ? { functionGroupsOf: (code: string) => functionGroups((named) => view.functionsFor(named), view, code) } : {}),
    deadlineMsOf: (code, fn) => view.lookup(code)?.functions[fn]?.deadlineMs,
    moduleOf: moduleCodeOf,
    strike: (reason) => { strikes.push(reason) },
    log: (message, level) => { logged.push(message); levels.push(level ?? 'warn') },
    ...(options.installCheck === true ? { installCheck: true as const } : {}),
    ...(options.privateSession === true ? { privateSession: true as const } : {}),
    backgroundEnded: (failure) => { backgroundEnds.push(failure) },
    lacks: (code, missing) => { lacks.push({ code, missing }) },
    condition: (id, words, standing) => { conditions.push(standing === true ? { id, words, standing } : { id, words }) },
    report: (stated, detail) => { facts.push({ facts: stated, detail }) },
    ...(options.provideWaitMs === undefined ? {} : { provideWaitMs: options.provideWaitMs }),
    ...(options.connected === undefined ? {} : { connected: options.connected }),
    ...(options.account === undefined ? {} : { account: options.account }),
    ...(options.agent === undefined ? {} : { agent: options.agent })
  })
  if (options.provide !== false) channel.receive({ type: 'ready', provides: [NET] })
  return { channel, router, sent, strikes, logged, levels, backgroundEnds, lacks, conditions, facts, seen, use, ledger, answerWith: (next) => { answer = next } }
}

/** The calls the document was sent, in order. */
export const callsOf = (sent: readonly ToIntegration[]): Array<Extract<ToIntegration, { type: 'call' }>> =>
  sent.filter((message): message is Extract<ToIntegration, { type: 'call' }> => message.type === 'call')

export const answersOf = (sent: readonly ToIntegration[]): Array<Extract<ToIntegration, { type: 'answer' }>> =>
  sent.filter((message): message is Extract<ToIntegration, { type: 'answer' }> => message.type === 'answer')
