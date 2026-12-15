// Making a protocol integration the one that opens the addresses of a scheme. It serves every page of the scheme and Orivon does not check
// what it sends, so it takes the place of the row in use only on the person's answer, a second press. The row it replaces stays installed
// and idle, one click back. A scheme whose links an app opens now (one the system hands over or one the person chose), or the browser asks about each time, is asked about
// the same way, since its links then open in the browser instead. A row the browser ships is asked about exactly as an installed one is:
// only where it came from differs. A row the build's own pre-install adds starts in use with no question, but one left idle (by the person, or by an
// earlier build) is asked about like any other when it is turned on by hand: the question names the program the system hands the scheme's links to.
import { offeringSite } from '../../integrations/claimed-schemes.js'
import { replaceActive } from '../../integrations/registry-edit.js'
import { findEntry } from '../../integrations/registry-model.js'
import type { EntryRef, IntegrationEntry } from '../../integrations/registry-model.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { holderWords, readSystemApps, schemeHolder } from './scheme-holder.js'
import type { SchemeHolder, SystemApp } from './scheme-holder.js'

const KEEP = 0
const REPLACE = 1

/** Asks `spec` where the person is looking, and answers what they pressed. */
export type Ask = (spec: QuestionSpec) => Promise<QuestionResult>

export interface ProtocolReplaceDeps {
  readonly service: Pick<IntegrationsService, 'entries' | 'change' | 'privateSession'>
  /** Why Orivon turned a row off, if it did. */
  readonly turnedOff: (entry: IntegrationEntry) => boolean
  /** The program the system hands a scheme's links to. Absent, only an app the person chose, or the browser asking each time, counts as holding them. */
  readonly systemApp?: SystemApp
}

/** A row's name with the site that offered it: the question must tell two rows apart whatever they are named, since a site's row can carry the browser's own row's name. A row no site offered is its name alone. */
function shownAs (row: IntegrationEntry): string {
  const site = offeringSite(row)
  return site === undefined ? row.name : `${row.name} (${site})`
}

/** The question: which scheme, which row leaves and which takes its place, answered by a second press. Nothing changes by the first. */
export function replaceQuestion (next: IntegrationEntry, current: IntegrationEntry): QuestionSpec {
  const scheme = next.key
  const [leaving, taking] = [shownAs(current), shownAs(next)]
  return {
    kind: 'consent',
    title: `Open ${scheme}:// addresses with ${taking}?`,
    message: `${leaving} stays installed but idle, so you can go back in one click (Integrations > Protocols).`,
    detail: `${taking} would serve the pages of ${scheme}:// addresses in your browser, with no check by Orivon of what it sends.`,
    warning: true,
    risk: 'high',
    buttons: [`Keep ${leaving}`, `Open with ${taking}`],
    cancelId: KEEP,
    doublePress: [REPLACE],
    doublePressNote: `Press Open with ${taking} twice: it would serve every ${scheme}:// page you open.`,
    focus: KEEP
  }
}

/** The question when the row would take the links of a scheme an app opens now: which scheme, which app, and that they would open in the browser instead. */
export function takeLinksQuestion (next: IntegrationEntry, holder: SchemeHolder): QuestionSpec {
  const scheme = next.key
  const taking = shownAs(next)
  return {
    kind: 'consent',
    title: `Open ${scheme}: links in the browser with ${taking}?`,
    message: `Now ${scheme}: links open in ${holderWords(holder)}. If ${taking} takes them, they open in the browser through ${taking} instead, with everything the link carries.`,
    detail: `${taking} would serve the pages of ${scheme}:// addresses in your browser, with no check by Orivon of what it sends. You can go back in one click (Integrations > Protocols).`,
    warning: true,
    risk: 'high',
    buttons: ['Keep links as they are', `Open with ${taking}`],
    cancelId: KEEP,
    doublePress: [REPLACE],
    doublePressNote: `Press Open with ${taking} twice: ${scheme}: links would stop opening in ${holder.name}.`,
    focus: KEEP
  }
}

export interface ProtocolReplace {
  /** Makes the row of `ref` the one that opens its scheme, asking first when it takes the place of another. */
  readonly use: (ref: EntryRef, ask: Ask) => Promise<DomainReply>
  /** Asks about the protocol rows among `rows` that an install left idle beside the one in use, until one is chosen for each scheme. A question that cannot be shown leaves it idle. */
  readonly offer: (rows: readonly EntryRef[], ask: Ask) => Promise<void>
}

export function createProtocolReplace (deps: ProtocolReplaceDeps): ProtocolReplace {
  async function use (ref: EntryRef, ask: Ask): Promise<DomainReply> {
    const row = findEntry(deps.service.entries(), ref)
    if (row === undefined || row.type !== 'protocol') return { ok: false, reason: 'unknown-entry' }
    if (deps.turnedOff(row)) return { ok: false, reason: 'turned-off' }
    if (deps.service.privateSession) return { ok: false, reason: 'private-session' }
    // Refused before the question: the answer to a change that cannot be made would be given for nothing.
    const dry = replaceActive(deps.service.entries(), ref)
    if (!dry.ok) return { ok: false, reason: dry.reason }
    const { replaced } = dry
    if (replaced !== undefined) {
      const answer = await ask(replaceQuestion(row, replaced))
      if (answer.clicked !== true || answer.response !== REPLACE) return { ok: false, reason: 'declined', detail: `${replaced.name} stays as it was: you did not replace it.` }
    } else if (row.state !== 'on') {
      // No protocol row serves the scheme yet, so its links still go where they went: to the app that holds them.
      const apps = await readSystemApps(deps.systemApp, [row.key])
      const holder = schemeHolder(deps.service.entries(), row.key, apps)
      if (holder !== undefined) {
        const answer = await ask(takeLinksQuestion(row, holder))
        if (answer.clicked !== true || answer.response !== REPLACE) return { ok: false, reason: 'declined', detail: `${row.key}: links stay with ${holder.name}.` }
      }
    }
    const changed = deps.service.change((entries) => replaceActive(entries, ref))
    return changed.ok ? { ok: true } : { ok: false, reason: changed.reason }
  }

  return {
    use,
    async offer (rows, ask) {
      const chosen = new Set<string>()
      for (const ref of rows) {
        const row = findEntry(deps.service.entries(), ref)
        if (row === undefined || row.type !== 'protocol' || row.state !== 'idle' || chosen.has(row.key)) continue
        try {
          const reply = await use(ref, ask)
          if (reply.ok) chosen.add(row.key)
        } catch (error) {
          console.warn(`[integrations] the offer to open a scheme with another integration could not be shown: ${String(error)}`)
        }
      }
    }
  }
}
