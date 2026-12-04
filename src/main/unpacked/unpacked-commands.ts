// What the Integrations page asks of the folders loaded as integrations: the list of folders, adding one through the folder picker, reloading, removing, showing a folder in the
// file manager, opening a report, the text "Copy log" copies, and the switch that turns the feature on. While `developer.unpackedIntegrations` is off every command answers
// `unavailable`, except the list, which says it is off, and the switch itself. See README.md.
import { problemReportPath } from '../diagnostics/problem-hook.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { InternalCaller } from '../pages/internal-ipc.js'
import type { FolderCard, FolderOutcome, UnpackedInstall } from './unpacked-install.js'
import type { DomainReply, IntegrationsDomainDeps } from '../integrations/integrations-domain.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { defaultHealth } from '../integrations/page-rows.js'
import { withUnpacked } from '../integrations/row-decorators.js'
import type { PageList } from '../integrations/page-rows.js'
import { MAX_ADDRESS_LENGTH, isText } from '../integrations/request-fields.js'
import type { Request } from '../integrations/request-fields.js'
import { NO_FOLDER_CHOSEN_WORDS, UNPACKED_NOT_HERE_WORDS, UNPACKED_OFF_WORDS, folderNameOf, unpackedLog } from './unpacked-words.js'

/** What runs the folders: the loading, reloading and removal of the install's own, over the folders written down. */
export type UnpackedRunner = UnpackedInstall

/** What the commands need from the running browser. */
export interface UnpackedHost {
  /** The runner, read at each ask: it is published when the install starts. Undefined where this window holds no folders, as a private window does not. */
  readonly runner: () => UnpackedRunner | undefined
  /** `developer.unpackedIntegrations`. */
  readonly on: () => boolean
  /** Sets it; false when the setting did not take the value. */
  readonly setOn: (on: boolean) => boolean
  /** Opens the folder picker over the window of the tab that asked: the folder chosen, or undefined when the person closed the picker. */
  readonly pickFolder: (caller: InternalCaller) => Promise<string | undefined>
  /** The tab a question about a folder is asked in. */
  readonly questionCaller: (caller: InternalCaller) => DialogCaller | undefined
}

export interface UnpackedCommandDeps {
  /** Without it, or without a runner, every command is unavailable and the list is empty. */
  readonly unpacked?: UnpackedHost
}

/** What a command answers while there is nothing to ask. */
export interface Unavailable {
  readonly kind: 'unavailable'
  readonly words: string
}

/** What adding or reloading a folder came to, in the words the card shows. */
export type UnpackedOutcome =
  | { readonly kind: 'loaded', readonly origin: string, readonly ids: readonly string[], readonly bundleHash: string, readonly words: string }
  | { readonly kind: 'unchanged' | 'cancelled', readonly origin?: string, readonly words: string }
  | { readonly kind: 'refused', readonly origin?: string, readonly words: string, readonly detail?: string }

export interface UnpackedCommands {
  /** `list` with the folder's name where a row of an unpacked integration draws its site, and `unpacked: { on, count }`, which is absent when this build has no switch. */
  readonly decorate: (list: PageList) => PageList
  /** Answers `unpacked.list`, `add`, `reload`, `remove`, `showFolder`, `log`, `report` and `setOn`; any other request: undefined. */
  readonly handle: (request: Request, caller: InternalCaller) => Promise<unknown>
}

/** The name of the folder `origin` is served from, for where a row draws its site; undefined for an origin no folder is written down for. */
export function folderNameFor (runner: UnpackedRunner | undefined, origin: string): string | undefined {
  const folder = runner?.folders().find((each) => each.origin === origin)
  return folder === undefined ? undefined : folderNameOf(folder.path)
}

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }
const WRONG_STATE: DomainReply = { ok: false, reason: 'wrong-state' }
const OFF: Unavailable = { kind: 'unavailable', words: UNPACKED_OFF_WORDS }
const NOT_HERE: Unavailable = { kind: 'unavailable', words: UNPACKED_NOT_HERE_WORDS }

export function unpackedCommands (service: Pick<IntegrationsService, 'entries'>, deps: UnpackedCommandDeps & Pick<IntegrationsDomainDeps, 'showFile' | 'openReport' | 'healthOf'>): UnpackedCommands {
  const host = deps.unpacked

  /** The runner when the commands may run, else the answer that says why not. */
  const available = (): { readonly runner: UnpackedRunner } | Unavailable => {
    if (host === undefined || !host.on()) return OFF
    const runner = host.runner()
    return runner === undefined ? NOT_HERE : { runner }
  }

  const outcomeOf = (outcome: FolderOutcome, runner: UnpackedRunner): UnpackedOutcome => {
    if (outcome.outcome === 'refused') return { kind: 'refused', ...(outcome.origin === undefined ? {} : { origin: outcome.origin }), words: outcome.words, ...(outcome.detail === undefined ? {} : { detail: outcome.detail }) }
    const words = outcome.outcome === 'unchanged' ? outcome.words : runner.lastOutcome(outcome.origin)?.words ?? ''
    return outcome.outcome === 'loaded' ? { kind: 'loaded', origin: outcome.origin, ids: outcome.ids, bundleHash: outcome.bundleHash, words } : { kind: outcome.outcome, origin: outcome.origin, words }
  }

  const cardOut = (card: FolderCard, runner: UnpackedRunner): object => {
    const last = runner.lastOutcome(card.origin)
    return {
      origin: card.origin,
      path: card.path,
      basename: card.name,
      host: new URL(card.origin).hostname,
      ...(card.bundleHash === undefined ? {} : { bundleHash: card.bundleHash }),
      declarations: card.integrations.map((each) => ({ id: each.declarationId, name: each.name, providerId: each.providerId })),
      state: card.state,
      ...(last === undefined ? {} : { lastOutcome: last })
    }
  }

  /** The folder a request names, among the ones written down; the answer that refuses the request when it names none. */
  const folderOf = (request: Request, runner: UnpackedRunner): { readonly origin: string, readonly path: string } | DomainReply => {
    if (!isText(request.origin, MAX_ADDRESS_LENGTH)) return INVALID
    const origin = request.origin
    return runner.folders().find((folder) => folder.origin === origin) ?? WRONG_STATE
  }

  async function logOf (origin: string, runner: UnpackedRunner): Promise<string | undefined> {
    const card = (await runner.list()).find((each) => each.origin === origin)
    if (card === undefined) return undefined
    const last = runner.lastOutcome(origin)
    const healthOf = deps.healthOf ?? defaultHealth
    const rows = service.entries()
    return unpackedLog({
      path: card.path,
      origin,
      bundleHash: card.bundleHash,
      integrations: card.integrations.map((each) => {
        const row = rows.find((entry) => entry.id === `${origin}#${each.declarationId}`)
        return { id: each.declarationId, providerId: each.providerId, health: row === undefined ? undefined : healthOf(row) }
      }),
      last,
      report: last?.problem === undefined ? undefined : problemReportPath(last.problem)
    })
  }

  return {
    decorate: (list) => {
      const named = withUnpacked(list, (origin) => folderNameFor(host?.runner(), origin))
      return host === undefined ? named : { ...named, unpacked: { on: host.on(), count: host.on() ? host.runner()?.folders().length ?? 0 : 0 } }
    },
    handle: async (request, caller) => {
      if (typeof request.type !== 'string' || !request.type.startsWith('unpacked.')) return undefined
      if (request.type === 'unpacked.setOn') {
        if (typeof request.on !== 'boolean') return INVALID
        if (host === undefined) return OFF
        return host.setOn(request.on) ? { ok: true } : { ok: false, reason: 'failed' }
      }
      const ready = available()
      if ('kind' in ready) return request.type === 'unpacked.list' ? { on: host?.on() === true, folders: [] } : ready
      const { runner } = ready
      switch (request.type) {
        case 'unpacked.list':
          return { on: true, folders: (await runner.list()).map((card) => cardOut(card, runner)) }
        case 'unpacked.add': {
          const path = await host?.pickFolder(caller)
          if (path === undefined) return { kind: 'cancelled', words: NO_FOLDER_CHOSEN_WORDS }
          return outcomeOf(await runner.add(path, host?.questionCaller(caller)), runner)
        }
        case 'unpacked.reload': {
          const folder = folderOf(request, runner)
          return 'ok' in folder ? folder : outcomeOf(await runner.reload(folder.origin, host?.questionCaller(caller)), runner)
        }
        case 'unpacked.remove': {
          const folder = folderOf(request, runner)
          if ('ok' in folder) return folder
          const removed = await runner.remove(folder.origin)
          if (removed.ok) return { ok: true }
          return { ok: false, reason: removed.reason === 'withdrawn' ? 'declined' : removed.reason, ...(removed.words === undefined ? {} : { detail: removed.words }) }
        }
        case 'unpacked.showFolder': {
          const folder = folderOf(request, runner)
          if ('ok' in folder) return folder
          if (deps.showFile === undefined) return { ok: false, reason: 'unavailable' }
          deps.showFile(folder.path)
          return { ok: true }
        }
        case 'unpacked.report': {
          const folder = folderOf(request, runner)
          if ('ok' in folder) return folder
          if (deps.openReport === undefined) return { ok: false, reason: 'unavailable' }
          deps.openReport(problemReportPath(runner.lastOutcome(folder.origin)?.problem), caller)
          return { ok: true }
        }
        case 'unpacked.log': {
          const folder = folderOf(request, runner)
          if ('ok' in folder) return folder
          const text = await logOf(folder.origin, runner)
          return text === undefined ? WRONG_STATE : { ok: true, copy: text }
        }
        default:
          return undefined
      }
    }
  }
}
