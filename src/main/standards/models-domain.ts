// What the Models page of Integrations may ask of the person's Claude Code, as one internal-IPC domain: list it where it stands in the order, connect it,
// check it, try again, move it up or down, choose a model and an effort, ask the program for its models again, and remove it. The page's requests are data from a
// document, so every field is checked again here, and a reply carries fixed words, never what a program said. Tied to Electron only through the `InternalDomain` type.
import { findEntry } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { move } from '../../integrations/registry-edit.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { CLAUDE_CODE_ID } from './claude-code/limits.js'
import { CLAUDE_ROW_ID } from './claude-code/claude-code-service.js'
import type { ClaudeCodeService } from './claude-code/claude-code-service.js'
import { MAX_MODEL_ID, rowIdOf } from './model-providers/rows.js'
import { isEffortChange } from './model-providers/model-choice.js'
import type { ChooseResult } from './model-providers/model-choice.js'
import { MODEL_CODE, modelGroupOf, modelsList, startOfDay } from './models-view.js'

export interface ModelsDomainDeps {
  /** Read at each request: the service is published after the pages start. */
  readonly claude: () => ClaudeCodeService | undefined
  readonly integrations: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession'>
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

/** What the person is told when their choice of model or effort was not kept. */
const CHOICE_WORDS: Readonly<Record<string, string>> = {
  'unknown-connection': 'That connection is no longer here.',
  'unknown-model': 'That model is not on the connection\'s list.',
  'no-effort': 'The model that will run takes no such effort.',
  'not-saved': 'The choice could not be kept.'
}

const refusal = (reason: string, words?: string): Reply => ({ ok: false, reason, words: words ?? 'It did not work.' })

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

const choiceReply = (result: ChooseResult): Reply => result.ok ? { ok: true } : refusal(result.reason, CHOICE_WORDS[result.reason])

export function modelsDomain (deps: ModelsDomainDeps): InternalDomain {
  const { integrations } = deps
  /** Moves the row of Claude Code one place past the connection next to it among the rows that answer `LLM_0_1`. */
  function nudge (direction: 'up' | 'down'): Reply {
    if (findEntry(integrations.entries(), { id: CLAUDE_ROW_ID, key: MODEL_CODE }) === undefined) return refusal('unknown-entry', CHOICE_WORDS['unknown-connection'])
    const result = integrations.change((entries) => {
      const group = modelGroupOf(entries)
      const at = group.findIndex((entry) => entry.id === CLAUDE_ROW_ID)
      const next = at + (direction === 'up' ? -1 : 1)
      // Past the first or the last row there is nowhere to go: the move is to where the row is.
      return move(entries, { id: CLAUDE_ROW_ID, key: MODEL_CODE }, next < 0 || next >= group.length ? at : next)
    })
    return result.ok ? { ok: true } : refusal(result.reason, 'The order was not changed.')
  }

  return {
    pages: ['settings'],
    handle: async (command) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as Record<string, unknown>
      const claude = deps.claude()
      if (request.type === 'list') {
        if (claude === undefined) return undefined
        // Detecting the person's Claude Code models is lazy: opening the page asks the program, and the page is told again when it has answered (`models.changed`), never kept waiting for it.
        if (claude.view().connected) void claude.models().catch((error: unknown) => { console.error('[models] asking the program for its models failed:', error) })
        return modelsList({
          group: modelGroupOf(integrations.entries()),
          claude: claude.view(),
          usage: claude.usageSince(startOfDay(deps.now())),
          isPrivate: integrations.privateSession
        })
      }
      if (claude === undefined) return UNAVAILABLE
      const isClaude = request.id === CLAUDE_CODE_ID
      switch (request.type) {
        case 'resume':
          if (!isClaude) return INVALID
          claude.resume()
          return { ok: true }
        case 'check':
          if (!isClaude) return INVALID
          await claude.check()
          return { ok: true }
        case 'remove':
          if (!isClaude) return INVALID
          await claude.disconnect()
          return { ok: true }
        case 'move':
          if (!isClaude || (request.direction !== 'up' && request.direction !== 'down')) return INVALID
          return nudge(request.direction)
        case 'choose': {
          const { connectionId, model, effort } = request
          if (connectionId !== CLAUDE_CODE_ID || (model !== undefined && model !== null && !text(model, MAX_MODEL_ID)) || !isEffortChange(effort)) return INVALID
          // Nothing to change is not a request: a field left out stays as it is and `null` returns it to the default.
          if (model === undefined && effort === undefined) return INVALID
          return choiceReply(await claude.choose({ ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) }))
        }
        case 'detectAgain':
          if (!claude.view().connected) return refusal('unknown-connection', CHOICE_WORDS['unknown-connection'])
          await claude.detectAgain()
          return { ok: true }
        case 'claudeCheck': {
          const { ok, code, words, version, plan } = await claude.check()
          return { ok: true, check: { ok, code, words, version, plan } }
        }
        case 'claudeConnect': {
          const connected = await claude.connect()
          return connected.ok ? { ok: true } : { ok: false, reason: connected.code, words: connected.words }
        }
        default:
          return undefined
      }
    }
  }
}
