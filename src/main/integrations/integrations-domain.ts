// What the Integrations page may ask of the registry: the rows with their groups, and the changes a person makes to
// them (move, switch, make default, go back to the built-in, remove, add from a site), whether the Web3 Score providers
// are mixed and whether each one's block list is used, and the rules a person sets for each payment type. Every request is data from a
// document, so each field is checked here; the registry's own refusals come back as a reason the page puts in words.
// A private window changes order and state for itself only, and adds or removes nothing.
import { SHA256_PATTERN } from '../../integrations/library-ref.js'
import { NO_LIBRARIES_STATUS } from '../libraries/library-rows.js'
import type { LibrariesFacts } from '../libraries/library-rows.js'
import { NoRoomToProtect } from '../libraries/library-store.js'
import { moveServedClaim } from '../../integrations/claim-order.js'
import { backToBuiltIn, makeDefault, move, moveInList, replaceActive, setState } from '../../integrations/registry-edit.js'
import type { RegistryEdit, RegistryReplacement } from '../../integrations/registry-edit.js'
import { BROWSER_SCOPE, DEFAULTED_TYPES, findEntry, groupOf, isDashboardChoice } from '../../integrations/registry-model.js'
import { loadTableOf } from '../../protocols/resolution/load-order.js'
import type { PaymentRulesSettings } from '../payments/payment-rules-settings.js'
import { paymentRulesReply, setAsidePaymentRules, setPaymentRule } from './payment-rules-reply.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import type { EntryRef, IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { problemReportPath } from '../diagnostics/problem-hook.js'
import { blockedWords, isBlockedFile } from './blocked-lists.js'
import { applyLoadOrder } from './builtins/loading.js'
import { entryCommands } from './entry-commands.js'
import { foundCommands } from './found-commands.js'
import { type ResolverRows, pendingCommands } from './pending-rows.js'
import type { FoundRecord } from './found-commands.js'
import type { DetailFacts } from './entry-detail.js'
import type { ChangeRefusal, IntegrationsService } from './integrations-service.js'
import type { RemoveRefusal, RemoveResult } from './remove-integration.js'
import { firstProblemRow, integrationNotes } from './integration-problems.js'
import { switchExtension } from './extension-switch.js'
import { inStepRefusal, withInStepRows } from './in-step-rows.js'
import { keptCommands } from './kept-commands.js'
import { packageCommands } from './package-commands.js'
import type { PackageCommandDeps } from './package-commands.js'
import type { KeptCommandDeps } from './kept-commands.js'
import { activateLinkRow, forgetHandler } from './link-scheme-rows.js'
import { linkChoiceCommands } from './link-choice-commands.js'
import type { LinkChoiceDeps } from './link-choice-commands.js'
import { isVerifiedImplementation } from '../../integrations/grant-record.js'
import { withMarks } from './integration-marks.js'
import type { MarkFacts } from './integration-marks.js'
import { withStandardHolders } from './standard-holders.js'
import type { HoldersFacts } from './standard-holders.js'
import { standardIsOn } from '../standards/standard-switch.js'
import { defaultHealth, leftOutRows, listSettings, pageList } from './page-rows.js'
import type { BrowserTunnelFacts, ModuleFacts } from './page-rows.js'
import { withBlockLists, withKeptKeys, withRecommendedLoad, withSchemeOrder, withVerified } from './row-decorators.js'
import type { BlockListFacts } from './row-decorators.js'
import { extensionIdOf, isPosition, isState, isText, isType, loadRowsOf, MAX_ADDRESS_LENGTH, MAX_ID_LENGTH, MAX_KEY_LENGTH } from './request-fields.js'
import type { Request } from './request-fields.js'
import { unpackedCommands } from '../unpacked/unpacked-commands.js'
import type { UnpackedCommandDeps } from '../unpacked/unpacked-commands.js'
import type { UsesBrowser, UsesSource } from './uses-facts.js'

/**
 * Why a request did not change anything. `unavailable` is a control whose feature this build does not have, and
 * `turned-off` a row Orivon switched off, which a person cannot switch on or make the default.
 */
export type DomainRefusal = ChangeRefusal | RemoveRefusal | 'invalid-request' | 'unavailable' | 'turned-off' | 'in-step' | 'failed' | 'declined' | 'half-set-aside'

export type DomainReply =
  | { readonly ok: true, readonly copy?: string, readonly records?: number, readonly release?: string, readonly leftover?: string, readonly folderRemains?: true }
  | { readonly ok: false, readonly reason: DomainRefusal, readonly detail?: string }

export interface IntegrationsDomainDeps extends KeptCommandDeps, UnpackedCommandDeps, PackageCommandDeps, LinkChoiceDeps {
  readonly service: IntegrationsService
  /** The standard modules the browser ships, to head a group with the title of its code. */
  readonly modules: readonly ModuleFacts[]
  /** Whether the browser's own build carries the packet an origin was added from (`carriedOriginsOf`); without it no row is told apart as one. */
  readonly carriedOrigin?: (origin: string | undefined) => boolean
  /** What a row reports about itself; without it a row is working unless it is off. */
  readonly healthOf?: (entry: Parameters<typeof defaultHealth>[0]) => IntegrationHealth
  /** Why Orivon turned a row off, if it did. Without it no row is. */
  readonly revocationOf?: (entry: Parameters<typeof defaultHealth>[0]) => string | undefined
  /** Removes an installed integration with everything its install put in the browser (grants, host, standards, bundle), in line with the installs. Without it a removal is unavailable. */
  readonly remove?: (id: string) => Promise<RemoveResult | { readonly ok: false, readonly reason: 'unavailable' }>
  /**
   * Switches and removes an installed extension, which the row of an extension stands for. Without it those rows cannot be changed here.
   */
  readonly extensions?: {
    readonly setEnabled: (id: string, on: boolean) => Promise<void>
    readonly uninstall: (id: string) => Promise<void>
  }
  /** Installs the integrations a site declares. Without it the page offers no 'Add from a site...'. */
  readonly installFrom?: (address: string, caller: InternalCaller) => Promise<DomainReply>
  /** Makes the row the dashboard a new tab opens, after the question an integration dashboard needs. Without it a dashboard is chosen like any exclusive row. */
  readonly useDashboard?: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  /** Makes the row the Crypto that answers its coin, after the question an installed Crypto needs. Without it a Crypto is chosen like any exclusive row. */
  readonly useCrypto?: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  /** Makes the row the AI agent in use, after the question an installed agent needs when it takes the place of another. Without it an agent is chosen like any exclusive row. */
  readonly useAgent?: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  /** Makes the row the protocol that opens its scheme, after the question it needs when it takes the place of another. Without it a protocol is chosen like any exclusive row. */
  readonly useProtocol?: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  /** Makes the row the default tunnel, written as Settings writes it, after the question an installed tunnel needs. Without it a tunnel is chosen like any exclusive row. */
  readonly useTunnel?: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  /** Opens the sheet that finds a provider for a code. Without it an unserved code is only said. */
  readonly findOne?: (code: string, caller: InternalCaller) => void
  /** Opens the sheet that finds a source for a record type nobody gathers. Without it a 'no source yet' row only says so. */
  readonly findSource?: (recordType: string, caller: InternalCaller) => void
  /** Opens the report page, in a tab of the window that asked, at `path` (`/problem/<id>` for a noted failure, `/` for the plain form). Without it the Health view offers no report. */
  readonly openReport?: (path: string, caller: InternalCaller) => void
  /** Shows a file in its folder in the system's file manager. Without it the card of a blocked file offers no such button. */
  readonly showFile?: (path: string) => void
  /** The clock the notes of failures are timed by. */
  readonly now?: () => number
  /** What an integration's own page reads of the browser. Without it the page has none. */
  readonly detail?: DetailFacts
  /** The node runner of an installed network node: whether an integration has one the browser can open now, and opening it in a sheet over the page that asked. Without it the page offers none. */
  readonly runner?: {
    readonly has: (id: string) => boolean
    readonly open: (id: string, caller: InternalCaller) => Promise<DomainReply>
  }
  /** The setup of an installed Account that declares a panel: how many accounts it lists now (null when this window offers no setup), and opening its panel in a sheet over the page that asked. Without it the page offers none. */
  readonly accountSetup?: {
    readonly accounts: (id: string) => Promise<number | null>
    readonly open: (id: string, caller: InternalCaller) => DomainReply
  }
  /** The switch of `web3.scoreMix`, which makes every Web3 Score provider that is on be asked. `set` answers whether the setting took it. Without it the page has no switch. */
  readonly scoreMix?: { readonly get: () => boolean, readonly set: (on: boolean) => boolean }
  /** The switch of `ai.agent`, which lets an AI agent run: off until the person turns it on. `set` answers whether the setting took it. Without it the AI agent list has no switch. */
  readonly agentSwitch?: { readonly get: () => boolean, readonly set: (on: boolean) => boolean }
  /** The browser's tunnel setting, which the Tunnel list's path reads. Without it the path reads the rows alone. */
  readonly browserTunnel?: () => BrowserTunnelFacts
  /** The shared copies of libraries, for the Libraries list. Without it the list is empty and nothing is removed. */
  readonly libraries?: LibrariesFacts
  /** The rules a person sets for each payment type. Without it the Payments list has none. */
  readonly paymentRules?: PaymentRulesSettings
  /** Asks the person on the tab the page is in; a way out of the question answers with its cancel button. Without it nothing that needs a question is done. */
  readonly ask?: (caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult>
  /** The icons the offering sites gave the installed rows, vetted: row id to `data:` URL. Without it every installed row is drawn with its letter tile. */
  readonly iconsOf?: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
  /** The per-provider switch "Use its block list". `set` answers whether the setting took it. Without it the rows have no switch. */
  readonly scoreFilters?: BlockListFacts & { readonly set: (id: string, on: boolean) => boolean }
  /** What the Web3 Score providers say of each integration, as the mark its row wears. Without it the rows wear none. */
  readonly marks?: MarkFacts
  /** Who holds a code grant now, so a standard that is off says how many holders it stopped. Read only while a standard is off. Without it no row says so. */
  readonly standardHolders?: HoldersFacts
  /** The record of the domains found for a proxy or a tunnel integration, which Name resolution lists. Read at each ask: it exists once the browser is ready. Without it the page lists none. */
  readonly found?: () => FoundRecord | undefined
  /** The name resolvers the build lists that the profile has not added, which Name resolution lists with Try again and the engine row's place. Read at each ask: the install publishes it once the packets are tried. Without it the page lists none. */
  readonly resolverRows?: () => ResolverRows | undefined
}

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }
const reply = (refusal: ChangeRefusal): DomainReply => ({ ok: false, reason: refusal })

const TURNED_OFF: DomainReply = { ok: false, reason: 'turned-off' }

export function integrationsDomain (deps: IntegrationsDomainDeps): InternalDomain {
  const { service } = deps
  const kept = keptCommands(service, deps)
  const packaged = packageCommands(service, deps.packages, { ...(deps.detail?.scoreOf === undefined ? {} : { scoreOf: deps.detail.scoreOf }), ...(deps.marks === undefined ? {} : { markOf: deps.marks.markOf }), ...(deps.iconsOf === undefined ? {} : { iconsOf: deps.iconsOf }), ...(deps.detail?.folderName === undefined ? {} : { folderName: deps.detail.folderName }) }, deps.addCarried)
  const found = foundCommands(service, deps.found ?? (() => undefined))
  const pending = pendingCommands(service, deps.resolverRows ?? (() => undefined))
  const linkChoices = linkChoiceCommands(service, (row) => deps.revocationOf?.(row) !== undefined, deps.linkChosen)
  const unpacked = unpackedCommands(service, deps)
  // The reason Orivon turned a row off is the one the list reads, so the page of the row and its line in the list agree.
  const entry = entryCommands(service, deps.detail === undefined ? undefined : { ...deps.detail, ...(deps.revocationOf === undefined ? {} : { revocationOf: deps.revocationOf }) })

  /** Runs one registry change and answers whether it was made. */
  const change = (edit: (entries: ReturnType<IntegrationsService['entries']>) => RegistryEdit | RegistryReplacement): DomainReply => {
    const result = service.change(edit)
    return result.ok ? { ok: true } : reply(result.reason)
  }

  /** The icons of the installed rows, and of the Accounts a private window leaves out, which its list draws too; a failure to read one is a row drawn with its tile, never a list that does not come. */
  const iconsOf = async (entries: readonly IntegrationEntry[]): Promise<ReadonlyMap<string, string>> => {
    try {
      return await deps.iconsOf?.(entries) ?? new Map()
    } catch (error) {
      console.warn(`[integrations] the icons of the installed rows were not read: ${String(error)}`)
      return new Map()
    }
  }

  /** A row the page names by its id and key; the registry refuses one that is not there. */
  const refOf = (request: Request): { id: string, key: string } | undefined =>
    isText(request.id, MAX_ID_LENGTH) && isText(request.key, MAX_KEY_LENGTH) ? { id: request.id, key: request.key } : undefined

  const turnedOff = (row: IntegrationEntry): boolean => deps.revocationOf?.(row) !== undefined

  /** What the list reads to say who answers each row's uses: the same record and facts the page of one integration reads. */
  const browser: UsesBrowser = { ...deps.detail, ...(deps.revocationOf === undefined ? {} : { revocationOf: deps.revocationOf }) }
  const usesSource: UsesSource = { grantOf: (row) => row.principal === undefined ? undefined : service.grants.get(row.principal), browser }

  function makeDefaultOf (request: Request): DomainReply {
    const ref = refOf(request)
    if (ref === undefined) return INVALID
    const row = findEntry(service.entries(), ref)
    if (row === undefined) return reply('unknown-entry')
    if (turnedOff(row)) return TURNED_OFF
    // The rows the browser made to remember a choice of link scheme go once another app is the active one.
    if (groupOf(row.type, row.key) === 'exclusive') return change((entries) => row.type === 'link-scheme' ? activateLinkRow(entries, ref) : replaceActive(entries, ref))
    if (DEFAULTED_TYPES.has(row.type)) return change((entries) => makeDefault(entries, ref))
    return reply('no-default')
  }

  /** A refusal because a file of the registry cannot be used carries the words that say which and the way out, whichever command was refused. */
  const withWords = (answer: unknown): unknown => {
    if (typeof answer !== 'object' || answer === null) return answer
    const refusal = answer as { readonly ok?: unknown, readonly reason?: unknown, readonly detail?: unknown }
    return refusal.ok === false && refusal.reason === 'list-unreadable' && refusal.detail === undefined ? { ...refusal, detail: blockedWords(service.blockedFiles()) } : answer
  }

  const domain: InternalDomain = {
    pages: ['settings'],
    handle: async (command, caller) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as Request
      switch (request.type) {
        case 'context':
          return {
            isPrivate: service.privateSession,
            canAddFromSite: !service.privateSession && deps.installFrom !== undefined,
            canFindOne: deps.findOne !== undefined,
            canFindSource: deps.findSource !== undefined,
            canReportProblem: deps.openReport !== undefined
          }
        case 'list': {
          const entries = service.entries()
          const verified = new Set(entries.filter((row) => row.principal !== undefined && isVerifiedImplementation(service.grants.get(row.principal)?.conformance)).map((row) => row.id))
          // A row of a package the build carries has a record with no count of tests: its vectors ran in the build's tests, and the row says it came with the browser.
          const carried = new Set(entries.filter((row) => row.principal !== undefined && row.origin !== undefined && deps.detail?.carried?.(row.origin) === true && service.grants.get(row.principal)?.conformance === undefined && service.grants.get(row.principal) !== undefined).map((row) => row.id))
          const listed = unpacked.decorate(withVerified(pageList(entries, deps.modules, deps.healthOf ?? defaultHealth, deps.revocationOf, usesSource, deps.browserTunnel?.().kind), (id) => verified.has(id), (id) => carried.has(id)))
          const held = deps.standardHolders === undefined ? listed : withStandardHolders(listed, deps.standardHolders, (code) => !standardIsOn(entries, code))
          const keysKept = withInStepRows(withKeptKeys(held, entries), entries, service.inStep.wordsOf)
          const marked = withSchemeOrder(withRecommendedLoad(deps.marks === undefined ? keysKept : withMarks(keysKept, entries, deps.marks), entries, deps.packages), entries, (row) => deps.revocationOf?.(row))
          const blocked = service.blockedFiles()
          const aside = service.setAsideFiles()
          const icons = await iconsOf([...entries, ...service.leftOutAccounts().filter((row) => row.type === 'account')])
          return {
            ...pending.withGroups(found.withGroups(deps.scoreFilters === undefined ? marked : withBlockLists(marked, deps.scoreFilters), entries)),
            ...listSettings(deps),
            ...leftOutRows(service.leftOutAccounts(), deps.modules, deps.healthOf ?? defaultHealth),
            ...(icons.size === 0 ? {} : { icons: Object.fromEntries(icons) }),
            ...kept.fields(),
            ...(blocked.length === 0 ? {} : { blocked: blockedWords(blocked), blockedFiles: service.blockedItems().map((item) => ({ ...item, canShow: deps.showFile !== undefined })) }),
            ...(aside.length === 0 ? {} : { setAside: aside.map((each) => ({ ...each, canShow: deps.showFile !== undefined })) })
          }
        }
        case 'setScoreMix': {
          if (typeof request.on !== 'boolean') return INVALID
          if (deps.scoreMix === undefined) return { ok: false, reason: 'unavailable' }
          return deps.scoreMix.set(request.on) ? { ok: true } : { ok: false, reason: 'failed' }
        }
        case 'setAgentsOn': {
          if (typeof request.on !== 'boolean') return INVALID
          if (deps.agentSwitch === undefined) return { ok: false, reason: 'unavailable' }
          return deps.agentSwitch.set(request.on) ? { ok: true } : { ok: false, reason: 'failed' }
        }
        case 'setScoreFilter': {
          if (!isText(request.id, MAX_ID_LENGTH) || typeof request.on !== 'boolean') return INVALID
          if (deps.scoreFilters === undefined) return { ok: false, reason: 'unavailable' }
          const { id, on } = request
          // Only a Web3 Score provider's row has a block list.
          if (!service.entries().some((row) => row.id === id && row.type === 'web3-score')) return reply('unknown-entry')
          return deps.scoreFilters.set(id, on) ? { ok: true } : { ok: false, reason: 'failed' }
        }
        case 'paymentRules':
          return deps.paymentRules === undefined ? { ok: false, reason: 'unavailable' } : paymentRulesReply(deps.paymentRules)
        case 'setPaymentRule':
          return await setPaymentRule(request, { settings: deps.paymentRules, ask: deps.ask, caller, privateSession: service.privateSession })
        case 'setAsidePaymentRules':
          return await setAsidePaymentRules({ settings: deps.paymentRules, ask: deps.ask, caller, privateSession: service.privateSession })
        case 'move': {
          const placed = await pending.move(request, new Set(service.entries().filter((row) => row.type === 'name-resolution').map((row) => row.key.toLowerCase()))) // a row of a namespace closed for a resolver not added is placed in that record, not in the registry
          if (placed !== undefined) return placed
          const ref = refOf(request)
          if (ref === undefined || !isPosition(request.toIndex)) return INVALID
          const toIndex = request.toIndex
          const confirmed = request.confirmed === true
          return change((entries) => move(entries, ref, toIndex, { confirmed }))
        }
        case 'moveInList': {
          // The place counts among every row of the type, which is how the load order is one table across record types.
          const ref = refOf(request)
          if (ref === undefined || !isPosition(request.toIndex)) return INVALID
          const toIndex = request.toIndex
          return change((entries) => moveInList(entries, ref, toIndex))
        }
        case 'moveClaim': {
          // The place counts among the schemes served now that share the row's identity, as the page draws them.
          const ref = refOf(request)
          if (ref === undefined || !isPosition(request.toIndex)) return INVALID
          const toIndex = request.toIndex
          return change((entries) => moveServedClaim(entries, ref, toIndex, (row) => deps.revocationOf?.(row)))
        }
        case 'arrangeLoading': {
          // Modes and places for the rows named; a row the registry does not hold, and a mode the row does not allow, make the whole request fail.
          const rows = loadRowsOf(request.rows)
          if (rows === undefined) return INVALID
          const known = loadTableOf(service.entries())
          for (const row of rows) {
            const source = known.find((each) => each.row.id === row.id)?.source
            if (source === undefined) return reply('unknown-entry')
            if (row.mode !== 'off' && turnedOff(source)) return TURNED_OFF
            if (loadTableOf([{ ...source, state: row.mode }])[0]?.row.mode !== row.mode) return reply('wrong-state')
          }
          return change(applyLoadOrder(rows))
        }
        case 'setState': {
          const ref = refOf(request)
          if (ref === undefined || !isState(request.state)) return INVALID
          const state = request.state
          const row = findEntry(service.entries(), ref)
          // A row a package keeps in step with another row is switched by that row, never here.
          const follows = row === undefined ? undefined : service.inStep.wordsOf(row)
          if (follows !== undefined) return { ok: false, reason: 'in-step', detail: inStepRefusal(follows) }
          if (state === 'on' && row !== undefined && isDashboardChoice(row) && deps.useDashboard !== undefined) return await deps.useDashboard(ref, caller)
          if (state === 'on' && row?.type === 'crypto' && deps.useCrypto !== undefined) return await deps.useCrypto(ref, caller)
          if (state === 'on' && row?.type === 'ai-agent' && deps.useAgent !== undefined) return await deps.useAgent(ref, caller)
          if (state === 'on' && row?.type === 'protocol' && deps.useProtocol !== undefined) return await deps.useProtocol(ref, caller)
          if (state !== 'off' && row !== undefined && turnedOff(row)) return TURNED_OFF
          // A row of the load order is a source of content: the owner's own record is loaded or not, never asked about.
          const extensionId = extensionIdOf(row)
          if (extensionId !== undefined) return await switchExtension(service, deps.extensions, extensionId, state)
          const effective = row?.type === 'data-gathering' ? loadTableOf([{ ...row, state }])[0]?.row.mode : undefined
          if (effective !== undefined && effective !== state) return reply('wrong-state')
          return change((entries) => setState(entries, ref, state))
        }
        case 'makeDefault': {
          const ref = refOf(request)
          const row = ref === undefined ? undefined : findEntry(service.entries(), ref)
          // A dashboard sees what is installed, a Crypto decides what is signed, an agent reads what is asked, a protocol serves its scheme's pages and a tunnel carries what has no tunnel of its own: each asks first.
          if (ref !== undefined && row !== undefined && isDashboardChoice(row) && deps.useDashboard !== undefined) return await deps.useDashboard(ref, caller)
          if (ref !== undefined && row?.type === 'crypto' && deps.useCrypto !== undefined) return await deps.useCrypto(ref, caller)
          if (ref !== undefined && row?.type === 'ai-agent' && deps.useAgent !== undefined) return await deps.useAgent(ref, caller)
          if (ref !== undefined && row?.type === 'protocol' && deps.useProtocol !== undefined) return await deps.useProtocol(ref, caller)
          if (ref !== undefined && row?.type === 'tunnel' && row.key === BROWSER_SCOPE && deps.useTunnel !== undefined) return await deps.useTunnel(ref, caller)
          return makeDefaultOf(request)
        }
        case 'useDashboard': {
          const ref = refOf(request)
          if (ref === undefined) return INVALID
          return deps.useDashboard === undefined ? { ok: false, reason: 'unavailable' } : await deps.useDashboard(ref, caller)
        }
        case 'backToBuiltIn': {
          // `type` names the command, so the integration type of the group travels as `kind`.
          if (!isType(request.kind) || !isText(request.key, MAX_KEY_LENGTH)) return INVALID
          const { kind, key } = request
          // A link scheme's way back also forgets the app that was only chosen, as it stood for nothing else.
          return change((entries) => kind === 'link-scheme' ? forgetHandler(entries, key) : backToBuiltIn(entries, kind, key))
        }
        case 'remove': {
          if (!isText(request.id, MAX_ID_LENGTH)) return INVALID
          if (service.privateSession) return reply('private-session')
          const extensionId = extensionIdOf(service.entries().find((row) => row.id === request.id))
          if (extensionId !== undefined) {
            if (deps.extensions === undefined) return { ok: false, reason: 'unavailable' }
            try {
              await deps.extensions.uninstall(extensionId)
            } catch (error) {
              console.warn(`[integrations] the extension ${extensionId} could not be removed: ${String(error)}`)
              return reply('not-saved')
            }
            return { ok: true }
          }
          if (deps.remove === undefined) return { ok: false, reason: 'unavailable' }
          const result = await deps.remove(request.id)
          // Removed all the same: the page says its files folder is still there, since nothing else will.
          if (result.ok) return result.folderRemains === true ? { ok: true, folderRemains: true } : { ok: true }
          if (result.reason === 'unavailable') return { ok: false, reason: 'unavailable' }
          // `words` are set for a refusal a blocked file caused: they say which file and, for a row held for this run only, when it goes.
          return result.reason === 'unknown' ? reply('unknown-entry') : { ok: false, reason: result.reason, ...('words' in result && result.words !== undefined ? { detail: result.words } : {}) }
        }
        case 'installFrom': {
          if (!isText(request.address, MAX_ADDRESS_LENGTH)) return INVALID
          if (service.privateSession) return reply('private-session')
          if (deps.installFrom === undefined) return { ok: false, reason: 'unavailable' }
          return await deps.installFrom(request.address.trim(), caller)
        }
        case 'entry':
          return isText(request.id, MAX_ID_LENGTH) ? await entry.entry(request.id) : INVALID
        case 'override': {
          const chosen = request.chosen
          if (!isText(request.id, MAX_ID_LENGTH) || !isText(request.code, MAX_KEY_LENGTH) || !(chosen === null || isText(chosen, MAX_ID_LENGTH))) return INVALID
          return entry.override(request.id, request.code, chosen)
        }
        case 'setGrant':
          return isText(request.id, MAX_ID_LENGTH) && isText(request.grant, MAX_KEY_LENGTH) && typeof request.on === 'boolean' ? entry.setGrant(request.id, request.grant, request.on) : INVALID
        case 'setUseGroup':
          return isText(request.id, MAX_ID_LENGTH) && isText(request.code, MAX_KEY_LENGTH) && isText(request.group, MAX_KEY_LENGTH) && typeof request.on === 'boolean' ? entry.setUseGroup(request.id, request.code, request.group, request.on) : INVALID
        case 'setBudget':
          return isText(request.id, MAX_ID_LENGTH) ? entry.setBudget(request.id, { code: request['code'], group: request['group'], dailyBudget: request['dailyBudget'] }) : INVALID
        case 'setPrivateWindows': {
          if (!isText(request.id, MAX_ID_LENGTH) || typeof request.allowed !== 'boolean') return INVALID
          // An extension runs in a private window by the browser's own switch for it, not by this row.
          const target = service.entries().find((row) => row.id === request.id)
          if (extensionIdOf(target) !== undefined) return reply('wrong-state')
          const result = service.setPrivateWindows(request.id, request.allowed)
          return result.ok ? { ok: true } : reply(result.reason)
        }
        case 'restart':
          return isText(request.id, MAX_ID_LENGTH) ? entry.restart(request.id) : INVALID
        case 'clearData':
          if (service.privateSession) return reply('private-session')
          return isText(request.id, MAX_ID_LENGTH) ? await entry.clearData(request.id) : INVALID
        case 'libraries':
          return { ok: true, libraries: deps.libraries?.list() ?? [], status: deps.libraries?.status() ?? NO_LIBRARIES_STATUS }
        case 'removeLibrary': {
          if (typeof request.sha256 !== 'string' || !SHA256_PATTERN.test(request.sha256)) return INVALID
          if (service.privateSession) return reply('private-session')
          if (deps.libraries === undefined) return { ok: false, reason: 'unavailable' }
          // The store rejects, having changed nothing, when it cannot write the list that keeps the copies beside it safe; for want of room, the page says how to make some.
          const removed = await deps.libraries.remove(request.sha256).catch((error: unknown) => error instanceof NoRoomToProtect ? 'no-room' as const : undefined)
          if (removed === 'no-room') return { ok: false, reason: 'no-room' }
          return removed === undefined ? reply('not-saved') : removed ? { ok: true } : reply('unknown-entry')
        }
        case 'removeUnlistedLibraries': {
          if (service.privateSession) return reply('private-session')
          if (deps.libraries === undefined) return { ok: false, reason: 'unavailable' }
          const removed = await deps.libraries.removeUnlisted()
          if (removed.ok) return { ok: true, removed: removed.removed, failed: removed.failed }
          return reply(removed.reason === 'blocked' ? 'wrong-state' : 'not-saved')
        }
        case 'findOne': {
          if (!isText(request.code, MAX_KEY_LENGTH)) return INVALID
          if (deps.findOne === undefined) return { ok: false, reason: 'unavailable' }
          deps.findOne(request.code, caller)
          return { ok: true }
        }
        case 'runner':
          return isText(request.id, MAX_ID_LENGTH) ? { ok: true, runner: deps.runner?.has(request.id) === true } : INVALID
        case 'openRunner': {
          if (!isText(request.id, MAX_ID_LENGTH)) return INVALID
          if (deps.runner === undefined) return { ok: false, reason: 'unavailable' }
          return await deps.runner.open(request.id, caller)
        }
        case 'setup':
          return isText(request.id, MAX_ID_LENGTH) ? { ok: true, accounts: await deps.accountSetup?.accounts(request.id) ?? null } : INVALID
        case 'openSetup': {
          if (!isText(request.id, MAX_ID_LENGTH)) return INVALID
          if (deps.accountSetup === undefined) return { ok: false, reason: 'unavailable' }
          return deps.accountSetup.open(request.id, caller)
        }
        case 'reportProblem': {
          if (!isText(request.id, MAX_ID_LENGTH)) return INVALID
          if (deps.openReport === undefined) return { ok: false, reason: 'unavailable' }
          const { id } = request
          const rows = service.entries().filter((row) => row.id === id)
          if (rows.length === 0) return reply('unknown-entry')
          // Only what the page lists as failing or not started, by the health it reads; a row Orivon turned off lists neither.
          const failing = firstProblemRow(rows.filter((row) => !turnedOff(row)), deps.healthOf ?? defaultHealth, deps.carriedOrigin)
          if (failing === undefined) return reply('wrong-state')
          deps.openReport(problemReportPath(integrationNotes.note(failing, (deps.now ?? Date.now)())), caller)
          return { ok: true }
        }
        case 'reportBlocked': {
          if (deps.openReport === undefined) return { ok: false, reason: 'unavailable' }
          const note = service.noteBlocked()
          // Only while a file is blocked: the note is main's own, so a page can name nothing else.
          if (note === undefined) return reply('wrong-state')
          deps.openReport(problemReportPath(note), caller)
          return { ok: true }
        }
        case 'armNewList': {
          if (!isBlockedFile(request.file)) return INVALID
          return service.armNewList(request.file, (deps.now ?? Date.now)()) ? { ok: true } : reply('wrong-state')
        }
        case 'cancelNewList':
          service.cancelNewList()
          return { ok: true }
        case 'startNewList': {
          if (!isBlockedFile(request.file)) return INVALID
          const done = service.startNewList(request.file, (deps.now ?? Date.now)())
          if (done.ok) return { ok: true, movedTo: done.movedTo }
          return done.reason === 'not-blocked' ? { ok: false, reason: 'wrong-state', detail: done.detail } : { ok: false, reason: 'failed', detail: done.detail }
        }
        case 'showSetAside': {
          if (typeof request.name !== 'string') return INVALID
          if (deps.showFile === undefined) return { ok: false, reason: 'unavailable' }
          // The page names the file it was told of; main knows whether the folder holds it and where.
          const path = service.setAsidePath(request.name)
          if (path === undefined) return reply('wrong-state')
          deps.showFile(path)
          return { ok: true }
        }
        case 'showBlockedFile': {
          if (!isBlockedFile(request.file)) return INVALID
          if (deps.showFile === undefined) return { ok: false, reason: 'unavailable' }
          // The page names the file; main knows where it is.
          const path = service.blockedPath(request.file)
          if (path === undefined) return reply('wrong-state')
          deps.showFile(path)
          return { ok: true }
        }
        case 'findSource': {
          // The type must be one a site can be loaded from, since the page's word is all main has for it.
          if (!isText(request.recordType, MAX_KEY_LENGTH) || recordTypeDefinition(request.recordType) === undefined) return INVALID
          if (deps.findSource === undefined) return { ok: false, reason: 'unavailable' }
          deps.findSource(request.recordType, caller)
          return { ok: true }
        }
        default:
          return await packaged.handle(request, caller) ?? found.handle(request) ?? await pending.handle(request) ?? linkChoices.handle(request) ?? await kept.handle(request) ?? await unpacked.handle(request, caller)
      }
    }
  }
  return { ...domain, handle: async (command, caller) => withWords(await domain.handle(command, caller)) }
}
