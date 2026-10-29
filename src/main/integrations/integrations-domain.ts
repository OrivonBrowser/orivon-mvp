// What the Integrations page may ask of the registry: the rows with their groups, and the changes a person makes to
// them (move, switch, make default, go back to the built-in, remove, add from a site) and whether the Web3 Score providers
// are mixed. Every request is data from a
// document, so each field is checked here; the registry's own refusals come back as a reason the page puts in words.
// A private window changes order and state for itself only, and adds or removes nothing.
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { IntegrationType } from '../../contracts/index.js'
import { backToBuiltIn, makeDefault, move, replaceActive, setState } from '../../integrations/registry-edit.js'
import type { RegistryEdit, RegistryReplacement } from '../../integrations/registry-edit.js'
import { DEFAULTED_TYPES, ENTRY_STATES, findEntry, groupOf, isWidgetKey } from '../../integrations/registry-model.js'
import type { EntryRef, EntryState, IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import { MAX_ROWS } from './entry-codec.js'
import { entryCommands } from './entry-commands.js'
import type { DetailFacts } from './entry-detail.js'
import type { ChangeRefusal, IntegrationsService } from './integrations-service.js'
import type { RemoveRefusal, RemoveResult } from './remove-integration.js'
import { forgetHandler, sweepIdleChoices } from './link-scheme-rows.js'
import { defaultHealth, pageList } from './page-rows.js'
import type { ModuleFacts } from './page-rows.js'

/** The longest id and key the registry takes (`registry-edit.ts` and `entry-codec.ts` bound them the same). */
const MAX_ID_LENGTH = 1024
const MAX_KEY_LENGTH = 128
const MAX_ADDRESS_LENGTH = 2048

/**
 * Why a request did not change anything. `unavailable` is a control whose feature this build does not have, and
 * `turned-off` a row Orivon switched off, which a person cannot switch on or make the default.
 */
export type DomainRefusal = ChangeRefusal | RemoveRefusal | 'invalid-request' | 'unavailable' | 'turned-off' | 'failed' | 'declined'

export type DomainReply =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: DomainRefusal, readonly detail?: string }

export interface IntegrationsDomainDeps {
  readonly service: IntegrationsService
  /** The standard modules the browser ships, to head a group with the title of its code. */
  readonly modules: readonly ModuleFacts[]
  /** What a row reports about itself; without it a row is working unless it is off. */
  readonly healthOf?: (entry: Parameters<typeof defaultHealth>[0]) => IntegrationHealth
  /** Why Orivon turned a row off, if it did. Without it no row is. */
  readonly revocationOf?: (entry: Parameters<typeof defaultHealth>[0]) => string | undefined
  /** Removes an installed integration with everything its install put in the browser (grants, host, standards, bundle), in line with the installs. Without it a removal is unavailable. */
  readonly remove?: (id: string) => Promise<RemoveResult | { readonly ok: false, readonly reason: 'unavailable' }>
  /** Installs the integrations a site declares. Without it the page offers no 'Add from a site...'. */
  readonly installFrom?: (address: string, caller: InternalCaller) => Promise<DomainReply>
  /** Makes the row the dashboard a new tab opens, after the question an integration dashboard needs. Without it a dashboard is chosen like any exclusive row. */
  readonly useDashboard?: (ref: EntryRef, caller: InternalCaller) => Promise<DomainReply>
  /** Opens the sheet that finds a provider for a code. Without it an unserved code is only said. */
  readonly findOne?: (code: string, caller: InternalCaller) => void
  /** What an integration's own page reads of the browser. Without it the page has none. */
  readonly detail?: DetailFacts
  /** The switch of `web3.scoreMix`, which makes every Web3 Score provider that is on be asked. `set` answers whether the setting took it. Without it the page has no switch. */
  readonly scoreMix?: { readonly get: () => boolean, readonly set: (on: boolean) => boolean }
}

interface Request {
  readonly [field: string]: unknown
  readonly type?: unknown
}

const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max
const isType = (value: unknown): value is IntegrationType => typeof value === 'string' && (INTEGRATION_TYPES as readonly string[]).includes(value)
const isState = (value: unknown): value is EntryState => typeof value === 'string' && (ENTRY_STATES as readonly string[]).includes(value)
const isPosition = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < MAX_ROWS

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }
const reply = (refusal: ChangeRefusal): DomainReply => ({ ok: false, reason: refusal })
const TURNED_OFF: DomainReply = { ok: false, reason: 'turned-off' }

export function integrationsDomain (deps: IntegrationsDomainDeps): InternalDomain {
  const { service } = deps
  // The reason Orivon turned a row off is the one the list reads, so the page of the row and its line in the list agree.
  const entry = entryCommands(service, deps.detail === undefined ? undefined : { ...deps.detail, ...(deps.revocationOf === undefined ? {} : { revocationOf: deps.revocationOf }) })

  /** Runs one registry change and answers whether it was made. */
  const change = (edit: (entries: ReturnType<IntegrationsService['entries']>) => RegistryEdit | RegistryReplacement): DomainReply => {
    const result = service.change(edit)
    return result.ok ? { ok: true } : reply(result.reason)
  }

  /** A row the page names by its id and key; the registry refuses one that is not there. */
  const refOf = (request: Request): { id: string, key: string } | undefined =>
    isText(request.id, MAX_ID_LENGTH) && isText(request.key, MAX_KEY_LENGTH) ? { id: request.id, key: request.key } : undefined

  const turnedOff = (row: IntegrationEntry): boolean => deps.revocationOf?.(row) !== undefined

  function makeDefaultOf (request: Request): DomainReply {
    const ref = refOf(request)
    if (ref === undefined) return INVALID
    const row = findEntry(service.entries(), ref)
    if (row === undefined) return reply('unknown-entry')
    if (turnedOff(row)) return TURNED_OFF
    if (groupOf(row.type, row.key) === 'exclusive') {
      return change((entries) => {
        const replaced = replaceActive(entries, ref)
        if (!replaced.ok || row.type !== 'link-scheme') return replaced
        // The rows the browser made to remember a choice go once another app is the active one.
        const swept = sweepIdleChoices(replaced.entries, row.key)
        return swept.ok ? { ...replaced, entries: swept.entries } : swept
      })
    }
    if (DEFAULTED_TYPES.has(row.type)) return change((entries) => makeDefault(entries, ref))
    return reply('no-default')
  }

  return {
    pages: ['integrations'],
    handle: async (command, caller) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as Request
      switch (request.type) {
        case 'context':
          return {
            isPrivate: service.privateSession,
            canAddFromSite: !service.privateSession && deps.installFrom !== undefined,
            canFindOne: deps.findOne !== undefined
          }
        case 'list':
          return { ...pageList(service.entries(), deps.modules, deps.healthOf ?? defaultHealth, deps.revocationOf), ...(deps.scoreMix === undefined ? {} : { scoreMix: deps.scoreMix.get() }) }
        case 'setScoreMix': {
          if (typeof request.on !== 'boolean') return INVALID
          if (deps.scoreMix === undefined) return { ok: false, reason: 'unavailable' }
          return deps.scoreMix.set(request.on) ? { ok: true } : { ok: false, reason: 'failed' }
        }
        case 'move': {
          const ref = refOf(request)
          if (ref === undefined || !isPosition(request.toIndex)) return INVALID
          const toIndex = request.toIndex
          return change((entries) => move(entries, ref, toIndex))
        }
        case 'setState': {
          const ref = refOf(request)
          if (ref === undefined || !isState(request.state)) return INVALID
          const state = request.state
          const row = findEntry(service.entries(), ref)
          if (state === 'on' && row?.type === 'dashboard' && !isWidgetKey(row.key) && deps.useDashboard !== undefined) return await deps.useDashboard(ref, caller)
          if (state !== 'off' && row !== undefined && turnedOff(row)) return TURNED_OFF
          return change((entries) => setState(entries, ref, state))
        }
        case 'makeDefault': {
          const ref = refOf(request)
          const row = ref === undefined ? undefined : findEntry(service.entries(), ref)
          // A dashboard sees the whole list of what is installed, so choosing one asks first.
          if (ref !== undefined && row?.type === 'dashboard' && !isWidgetKey(row.key) && deps.useDashboard !== undefined) return await deps.useDashboard(ref, caller)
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
          if (deps.remove === undefined) return { ok: false, reason: 'unavailable' }
          const result = await deps.remove(request.id)
          if (result.ok) return { ok: true }
          if (result.reason === 'unavailable') return { ok: false, reason: 'unavailable' }
          return result.reason === 'unknown' ? reply('unknown-entry') : { ok: false, reason: result.reason }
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
        case 'setPrivateWindows': {
          if (!isText(request.id, MAX_ID_LENGTH) || typeof request.allowed !== 'boolean') return INVALID
          const result = service.setPrivateWindows(request.id, request.allowed)
          return result.ok ? { ok: true } : reply(result.reason)
        }
        case 'restart':
          return isText(request.id, MAX_ID_LENGTH) ? entry.restart(request.id) : INVALID
        case 'findOne': {
          if (!isText(request.code, MAX_KEY_LENGTH)) return INVALID
          if (deps.findOne === undefined) return { ok: false, reason: 'unavailable' }
          deps.findOne(request.code, caller)
          return { ok: true }
        }
        default:
          return undefined
      }
    }
  }
}
