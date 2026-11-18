// What the Models page of Integrations may ask of the model connections, as one internal-IPC domain: list them in the order they are asked with the
// models each offers and what the person chose, connect each kind, check, try again, sign in again, move up or down, choose a model and an effort, ask the
// person's Claude Code for its models again, remove, and the one setting about who pays. The page's requests are data from a document, so every field is
// checked again here, and a reply carries fixed words, never what a service said. A key passes through `add` and is held by nothing here. Tied to Electron
// only through the `InternalDomain` type.
import { findEntry } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { move } from '../../integrations/registry-edit.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { CLAUDE_CODE_ID } from './claude-code/limits.js'
import { CLAUDE_ROW_ID } from './claude-code/claude-code-service.js'
import type { ClaudeCodeService } from './claude-code/claude-code-service.js'
import { MAX_MODEL_ID, MAX_NAME, checkBaseUrl, isModelRowId, rowIdOf } from './model-providers/connection.js'
import { MAX_SECRET } from './model-providers/credential-vault.js'
import { isEffortChange } from './model-providers/model-choice.js'
import type { ChooseResult } from './model-providers/model-choice.js'
import { MODEL_CODE } from './model-providers/model-provider.js'
import type { ConnectResult, ModelService } from './model-providers/model-service.js'
import { PLAN_WORDS } from './model-providers/plan-words.js'
import { SIGN_IN_WORDS } from './model-providers/plan-sign-in.js'
import { KIND_CHOICES, modelGroupOf, modelsList, startOfDay } from './models-view.js'

export interface ModelsDomainDeps {
  /** Read at each request: the services are published after the pages start. */
  readonly models: () => ModelService | undefined
  readonly claude: () => ClaudeCodeService | undefined
  readonly integrations: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession'>
  /** `models.fallbackToPerRequest`: whether a call a plan could not answer may go to a connection paid per request. */
  readonly fallback: { readonly get: () => boolean, readonly set: (on: boolean) => boolean }
  readonly now: () => number
}

/** What the page is told of a request: done, or why not in words main fixed. */
export type ModelsReply = { readonly ok: true } | { readonly ok: false, readonly reason: string, readonly words?: string }

/** What looking for the person's Claude Code found, in words that name no path and no account. */
export interface ClaudeCheckReply {
  readonly ok: true
  readonly check: { readonly ok: boolean, readonly code: string, readonly words: string, readonly version: string, readonly plan: string }
}

type Reply = ModelsReply

const INVALID: Reply = { ok: false, reason: 'invalid-request' }
const UNAVAILABLE: Reply = { ok: false, reason: 'unavailable', words: 'This is not available in this window.' }
const MAX_ADDRESS = 2048

/** What the person is told when a connection was not made or changed, for the refusals the service names. The service's own words, where it gives them, win. */
const REFUSAL_WORDS: Readonly<Record<string, string>> = {
  invalid: 'Check the name and the address, then try again.',
  'too-many': 'You have the most connections Orivon keeps. Remove one first.',
  'no-key': 'This service needs an API key.',
  'bad-key': 'That key cannot be used here.',
  'check-failed': 'The service did not answer the check.',
  'not-kept': 'The connection could not be kept on this computer, so nothing was added.',
  unavailable: 'Signing in is not available in this window.',
  already: 'That account is already connected.',
  'sign-in': 'The sign-in did not finish.',
  'not-local': 'A server is reached directly only on this computer or a home network: use localhost, 127.0.0.1 or an address such as 192.168.1.20.',
  'not-removed': 'It could not be removed from this computer, so it is still listed.'
}

/** What the person is told when their choice of model or effort was not kept. */
const CHOICE_WORDS: Readonly<Record<string, string>> = {
  'unknown-connection': 'That connection is no longer here.',
  'unknown-model': 'That model is not on the connection\'s list.',
  'no-effort': 'The model that will run takes no such effort.',
  'not-saved': 'The choice could not be kept.'
}

const refusal = (reason: string, words?: string): Reply => ({ ok: false, reason, words: words ?? REFUSAL_WORDS[reason] ?? 'It did not work.' })

const sentence = (words: string): string => {
  const trimmed = words.trim()
  const capital = `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`
  return /[.!?]$/.test(capital) ? capital : `${capital}.`
}

/** The service's fixed fragment for a refused connection, as a sentence for the person; none when it gave none. */
const addWords = (reason: string, words: string | undefined): string | undefined => {
  if (words === undefined || words === '') return undefined
  return reason === 'check-failed' ? `Orivon could not check it: ${words}.` : sentence(words)
}

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

const choiceReply = (result: ChooseResult): Reply => result.ok ? { ok: true } : refusal(result.reason, CHOICE_WORDS[result.reason])

function connectReply (result: ConnectResult): Reply {
  if (result.ok) return { ok: true }
  if (result.reason !== 'sign-in' || result.failure === undefined) return refusal(result.reason)
  const why = SIGN_IN_WORDS[result.failure]
  return refusal(result.reason, `The sign-in did not finish: ${why}. Close its tab if one is open, then try again.`)
}

export function modelsDomain (deps: ModelsDomainDeps): InternalDomain {
  const { integrations } = deps
  /** A row the page lists: a connection of the person's, or their Claude Code. */
  const isConnectionRow = (entry: IntegrationEntry): boolean => isModelRowId(entry.id) || entry.id === CLAUDE_ROW_ID

  /** Moves the row of `id` past the connection next to it: the connections are the person's, and any other row that answers stays where it is relative to the rest. */
  function nudge (id: string, direction: 'up' | 'down'): Reply {
    const rowId = rowIdOf(id)
    if (findEntry(integrations.entries(), { id: rowId, key: MODEL_CODE }) === undefined) return refusal('unknown-entry', 'That connection is no longer here.')
    const result = integrations.change((entries) => {
      const group = modelGroupOf(entries)
      const at = group.findIndex((entry) => entry.id === rowId)
      const step = direction === 'up' ? -1 : 1
      let next = at + step
      while (next >= 0 && next < group.length && !isConnectionRow(group[next] as IntegrationEntry)) next += step
      // Past the first or the last connection there is nowhere to go: the move is to where the row is.
      return move(entries, { id: rowId, key: MODEL_CODE }, next < 0 || next >= group.length ? at : next)
    })
    return result.ok ? { ok: true } : refusal(result.reason, 'The order was not changed.')
  }

  return {
    pages: ['settings'],
    handle: async (command) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as Record<string, unknown>
      const models = deps.models()
      const claude = deps.claude()
      if (request.type === 'list') {
        if (models === undefined) return undefined
        const group = modelGroupOf(integrations.entries())
        // Detecting the person's Claude Code models is lazy: opening the page asks the program, and the page is told again when it has answered (`models.changed`), never kept waiting for it.
        if (claude?.view().connected === true) void claude.models().catch((error: unknown) => { console.error('[models] asking the program for its models failed:', error) })
        return modelsList({
          group,
          connections: models.connections(),
          choices: await models.choices(),
          claude: claude?.view(),
          usage: (id) => id === CLAUDE_CODE_ID ? claude?.usageSince(startOfDay(deps.now())) : models.usageSince(startOfDay(deps.now())).get(id),
          isPrivate: integrations.privateSession,
          canSignIn: models.canSignIn,
          canClaude: claude !== undefined,
          fallbackToPerRequest: deps.fallback.get(),
          keysPersist: await models.keysPersist()
        })
      }
      if (request.type === 'planWords') return PLAN_WORDS
      if (models === undefined) return UNAVAILABLE
      switch (request.type) {
        case 'add': {
          const choice = KIND_CHOICES.find((each) => each.kind === request.kind && each.flow === request.flow)
          const { name, baseUrl, key } = request
          if (choice === undefined || !text(name, MAX_NAME)) return INVALID
          if ((baseUrl !== undefined && !text(baseUrl, MAX_ADDRESS)) || (key !== undefined && !text(key, MAX_SECRET))) return INVALID
          // A hosted service is reached at its own address, never one the page gives. A server is reached directly at the address given, so it must be this computer's or a home network's.
          if (choice.flow === 'key' && baseUrl !== undefined) return INVALID
          if (choice.flow === 'local' && baseUrl !== undefined) {
            const address = checkBaseUrl(baseUrl)
            if (!address.ok || !address.local) return refusal('not-local')
          }
          const added = await models.add({ kind: choice.kind, name, ...(baseUrl === undefined ? {} : { baseUrl }) }, key)
          return added.ok ? { ok: true } : refusal(added.reason, addWords(added.reason, added.words))
        }
        case 'connectChatGpt':
          return connectReply(await models.connectChatGpt())
        case 'signInAgain': {
          if (!text(request.id, 64)) return INVALID
          return connectReply(await models.signInAgain(request.id))
        }
        case 'resume': {
          if (!text(request.id, 64)) return INVALID
          if (request.id === CLAUDE_CODE_ID) claude?.resume()
          else models.resume(request.id)
          return { ok: true }
        }
        case 'check': {
          if (!text(request.id, 64)) return INVALID
          if (request.id === CLAUDE_CODE_ID) {
            if (claude === undefined) return UNAVAILABLE
            await claude.check()
            return { ok: true }
          }
          return await models.refresh(request.id) ? { ok: true } : refusal('check-failed', 'The service did not answer the check, so the list of models is as it was.')
        }
        case 'remove': {
          if (!text(request.id, 64)) return INVALID
          if (request.id === CLAUDE_CODE_ID) {
            if (claude === undefined) return UNAVAILABLE
            await claude.disconnect()
            return { ok: true }
          }
          return await models.remove(request.id) ? { ok: true } : refusal('not-removed')
        }
        case 'move': {
          if (!text(request.id, 64) || (request.direction !== 'up' && request.direction !== 'down')) return INVALID
          return nudge(request.id, request.direction)
        }
        case 'choose': {
          const { connectionId, model, effort } = request
          if (!text(connectionId, 64) || (model !== undefined && model !== null && !text(model, MAX_MODEL_ID)) || !isEffortChange(effort)) return INVALID
          // Nothing to change is not a request: a field left out stays as it is and `null` returns it to the default.
          if (model === undefined && effort === undefined) return INVALID
          const change = { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) }
          if (connectionId !== CLAUDE_CODE_ID) return choiceReply(await models.choose(connectionId, change))
          return claude === undefined ? UNAVAILABLE : choiceReply(await claude.choose(change))
        }
        case 'detectAgain': {
          if (claude === undefined) return UNAVAILABLE
          if (!claude.view().connected) return refusal('unknown-connection', CHOICE_WORDS['unknown-connection'])
          await claude.detectAgain()
          return { ok: true }
        }
        case 'claudeCheck': {
          if (claude === undefined) return UNAVAILABLE
          const { ok, code, words, version, plan } = await claude.check()
          return { ok: true, check: { ok, code, words, version, plan } }
        }
        case 'claudeConnect': {
          if (claude === undefined) return UNAVAILABLE
          const connected = await claude.connect()
          return connected.ok ? { ok: true } : { ok: false, reason: connected.code, words: connected.words }
        }
        case 'setFallback': {
          if (typeof request.on !== 'boolean') return INVALID
          return deps.fallback.set(request.on) ? { ok: true } : refusal('not-saved', 'The setting could not be kept.')
        }
        default:
          return undefined
      }
    }
  }
}
