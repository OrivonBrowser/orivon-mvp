// The widgets a person added: each is one row of the dashboard type in the registry, keyed `widget:<id>`, in a group of its own
// that is additive, so adding one never changes which dashboard a new tab opens. The row holds the widget as the site declared it
// in the manifest read at the root the site's name leads to now, never as a page claims it. Adding asks one low-risk question.
import type { IntegrationWidget } from '../../contracts/index.js'
import { addWidget } from '../../integrations/registry-edit.js'
import { subjectOfSite } from '../../integrations/revocations.js'
import { turnedOffWords } from '../../integrations/revoked-rows.js'
import { WIDGET_KEY_PREFIX, allowedInPrivateWindows, isWidgetKey } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entryCanonicalPath } from '../../loader/fetch/bundle.js'
import type { Loader } from '../../loader/index.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { blockedWords } from '../integrations/blocked-lists.js'
import { heldEntryRefusal, privateWindow, tooManyRows } from '../integrations/install-refusals.js'
import { noteRefusedAdd } from '../integrations/unread-problems.js'
import type { AddOneReply } from '../integrations/install-entry-points.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'

const NOT_NOW = 0
const ADD = 1

/** An added widget as the registry holds it. */
export interface AddedWidget {
  /** The registry id, `<origin>#widget:<id>`. */
  readonly id: string
  readonly origin: string
  readonly widget: IntegrationWidget
  readonly entry: IntegrationEntry
}

/** The widgets a window can place: the rows that are on, and in a private window only those the person let in. */
export function addedWidgets (entries: readonly IntegrationEntry[], privateSession: boolean): readonly AddedWidget[] {
  const found: AddedWidget[] = []
  for (const entry of entries) {
    if (entry.widget === undefined || entry.origin === undefined || entry.state !== 'on') continue
    if (privateSession && !allowedInPrivateWindows(entry)) continue
    found.push({ id: entry.id, origin: entry.origin, widget: entry.widget, entry })
  }
  return found
}

/** The address of a widget's page: its site's origin and the canonical path of the entry it declared; null when the path does not resolve inside the site. */
export function widgetUrl (added: Pick<AddedWidget, 'origin' | 'widget'>): string | null {
  const path = entryCanonicalPath(added.origin, added.widget.entry)
  return path === null ? null : `${added.origin}${path}`
}

/** The question: one thing, low risk, nothing granted to the site. */
export function widgetQuestion (widget: IntegrationWidget, origin: string): QuestionSpec {
  const shown = formatOriginForDisplay(origin)
  return {
    kind: 'consent',
    title: `Show ${widget.name} from ${shown} on your new tab?`,
    message: `${widget.name} is a small page of ${shown}. Your new tab shows it. It runs as that site and keeps whatever that site already holds.`,
    detail: 'You can remove it from orivon://settings/integrations/type/dashboard at any time.',
    origin,
    risk: 'low',
    buttons: ['Not now', 'Add'],
    cancelId: NOT_NOW,
    focus: NOT_NOW
  }
}

export interface WidgetAdderDeps {
  readonly loader: Pick<Loader, 'readManifest'>
  readonly integrations: Pick<IntegrationsService, 'change' | 'entries' | 'privateSession' | 'holdsUnreadableId' | 'holdsPastCapId' | 'revocationFor' | 'roomForRows' | 'wouldRefuse' | 'blockedFiles'> & Partial<Pick<IntegrationsService, 'keptHoldsAlone'>>
  readonly ask: (caller: DialogCaller | undefined, spec: QuestionSpec) => Promise<QuestionResult>
  readonly now: () => number
}

export interface WidgetAdder {
  /** Adds the widget a row of 'Brings its own' names (`widget:<id>`) of the site at `origin`, asking in the tab that pressed Add. */
  readonly add: (origin: string, rowId: string, caller?: DialogCaller) => Promise<AddOneReply>
}

const refused = (words: string): AddOneReply => ({ outcome: 'refused', words })

/** A refusal of an add that the registry has not noted itself: noted for the report as well as returned. */
function notedRefusal (why: { readonly code: string, readonly words: string }): AddOneReply {
  noteRefusedAdd(why.code)
  return refused(why.words)
}

export function createWidgetAdder (deps: WidgetAdderDeps): WidgetAdder {
  return {
    async add (origin, rowId, caller) {
      if (deps.integrations.privateSession) return refused(privateWindow().words)
      if (!isWidgetKey(rowId)) return refused('This site does not bring that.')
      const read = await deps.loader.readManifest(`${origin}/`)
      if (read.kind !== 'app') return refused(`Orivon could not read what ${formatOriginForDisplay(origin)} offers.`)
      const widget = read.manifest.widgets?.find((candidate) => `${WIDGET_KEY_PREFIX}${candidate.id}` === rowId)
      if (widget === undefined) return refused('This site does not bring that.')
      const id = `${read.canonicalOrigin}#${rowId}`
      if (deps.integrations.entries().some((entry) => entry.id === id)) return refused(`${widget.name} is already added.`)
      const turnedOff = deps.integrations.revocationFor(subjectOfSite(read.canonicalOrigin))
      if (turnedOff !== undefined) return refused(turnedOffWords(turnedOff))
      if (deps.integrations.holdsUnreadableId(id)) return notedRefusal(heldEntryRefusal(deps.integrations, id, widget.name))
      if (deps.integrations.roomForRows() < 1) return notedRefusal(tooManyRows(widget.name))
      const edit = (entries: readonly IntegrationEntry[]) => addWidget(entries, { origin: read.canonicalOrigin, widget, installedAt: deps.now() })
      // Before the question: a widget that cannot be written down would be asked about for nothing.
      if (deps.integrations.wouldRefuse(edit) === 'list-unreadable') return refused(blockedWords(deps.integrations.blockedFiles()))
      const answer = await deps.ask(caller, widgetQuestion(widget, read.canonicalOrigin))
      if (answer.response !== ADD) return { outcome: 'cancelled' }
      const added = deps.integrations.change(edit)
      if (added.ok) return { outcome: 'installed' }
      if (added.reason === 'list-unreadable') return refused(blockedWords(deps.integrations.blockedFiles()))
      // The registry that refused for lack of room has noted it already.
      return refused(added.reason === 'full' ? tooManyRows(widget.name).words : 'Orivon could not add it.')
    }
  }
}
