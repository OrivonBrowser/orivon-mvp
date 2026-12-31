// What the Settings page may ask about the ways of writing addresses: the list (the person's own and the ones integrations bring), add, edit and
// remove the person's own, and see what a draft would open. The requests are data from a document, so every field is checked here.
import { NAME_FORMS } from '../../protocols/name-forms.js'
import type { LiveNameForm } from '../../protocols/name-forms.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { checkOwnName, offeredUrl } from './own-name-rules.js'
import type { OwnNameDraft } from './own-name-rules.js'
import { MAX_OWN_NAME_ID_LENGTH } from './own-name-store.js'
import type { OwnNameResult, OwnNameStore } from './own-name-store.js'

interface OwnNameRequest {
  readonly type?: unknown
  readonly id?: unknown
  readonly name?: unknown
  readonly written?: unknown
  readonly opens?: unknown
}

/** Far past any valid field, so a document cannot hand a megabyte string to the rules. */
const MAX_FIELD = 4096

export interface OwnNamesHost {
  readonly isPrivate: boolean
}

function draftFrom (request: OwnNameRequest): OwnNameDraft | null {
  const { name, written, opens } = request
  if (![name, written, opens].every((field): field is string => typeof field === 'string' && field.length <= MAX_FIELD)) return null
  return { name: name as string, written: written as string, opens: opens as string }
}

const idFrom = (request: OwnNameRequest): string | null => typeof request.id === 'string' && request.id.length <= MAX_OWN_NAME_ID_LENGTH ? request.id : null

const outcome = (result: OwnNameResult): OwnNameResult => result.ok ? { ok: true } : { ok: false, reason: result.reason, ...(result.field === undefined ? {} : { field: result.field }) }

const PLACEHOLDER_SAMPLE: Readonly<Record<string, string>> = { name: 'bob' }

/** A draft that would be saved, shown with a value in each placeholder: `~bob` and what it opens. Null while the draft breaks a rule. */
function exampleOf (draft: OwnNameDraft): { readonly written: string, readonly opens: string } | null {
  const check = checkOwnName({ ...draft, name: draft.name.trim() === '' ? 'example' : draft.name })
  if (!check.ok) return null
  const written = check.value.written.replace(/\{([a-z]+)\}/g, (_, word: string) => PLACEHOLDER_SAMPLE[word] ?? word)
  const opens = offeredUrl(check.value, written)
  return opens === undefined ? null : { written, opens }
}

/** A name of each place a form allows, as `name@place`. */
function sampleOf ({ sign, places }: LiveNameForm): string {
  return places.map((place) => place === 'before' ? `${sign}place` : place === 'after' ? `place${sign}` : `name${sign}place`).join(', ')
}

export function ownNamesDomain (store: OwnNameStore, host: OwnNamesHost): InternalDomain {
  const list = (): unknown => ({
    names: store.all(),
    kinds: NAME_FORMS.all().map((form) => ({ sample: sampleOf(form), by: form.by, row: form.row })),
    isPrivate: host.isPrivate
  })

  return {
    pages: ['settings'],
    handle: (command) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as OwnNameRequest
      const id = idFrom(request)
      switch (request.type) {
        case 'list':
          return list()
        case 'add': {
          const draft = draftFrom(request)
          return draft === null ? { ok: false, reason: 'required' } : outcome(store.add(draft))
        }
        case 'update': {
          const draft = draftFrom(request)
          return id === null || draft === null ? { ok: false, reason: 'not-found' } : outcome(store.update(id, draft))
        }
        case 'remove':
          return id === null ? { ok: false, reason: 'not-found' } : outcome(store.remove(id))
        case 'example': {
          const draft = draftFrom(request)
          return draft === null ? null : exampleOf(draft)
        }
        default:
          return undefined
      }
    }
  }
}
