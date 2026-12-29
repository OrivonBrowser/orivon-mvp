// The one request that sets what a link scheme's links do (`setLinkChoice`): the page names a scheme, one of its three choices and, for the choice that
// opens the links inside Orivon, which integration does. The change is the registry's own (`link-scheme-rows.ts`), the same active row the Integrations
// page's other controls move, so a choice made here and one made there cannot disagree. A page is untrusted, so each field is checked here.
import { entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isHandableScheme } from '../sessions/external-links.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { LINK_CHOICES, setLinkChoice } from './link-scheme-rows.js'
import type { LinkChoice } from './link-scheme-rows.js'
import { MAX_ID_LENGTH, MAX_KEY_LENGTH, isText } from './request-fields.js'
import type { Request } from './request-fields.js'

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }
const TURNED_OFF: DomainReply = { ok: false, reason: 'turned-off' }

const isChoice = (value: unknown): value is LinkChoice => typeof value === 'string' && (LINK_CHOICES as readonly string[]).includes(value)

/** What the Integrations domain is given for the link choices. */
export interface LinkChoiceDeps {
  /** Told of each scheme whose link choice the person just set on the Link schemes page, so an app this session remembered for it gives way. Without it nothing is told. */
  readonly linkChosen?: (scheme: string) => void
}

export interface LinkChoiceCommands {
  /** Answers `setLinkChoice` (`scheme`, `choice`, and `id` for 'orivon', which names the integration; the first one that can open the scheme when it is left out); any other request: undefined. */
  readonly handle: (request: Request) => DomainReply | undefined
}

/** `turnedOff` says whether Orivon turned a row off: such a row is never chosen to open links. `chosen` is told of each scheme whose choice was just set, also when it was set to what it already was. */
export function linkChoiceCommands (service: Pick<IntegrationsService, 'change' | 'entries'>, turnedOff: (row: IntegrationEntry) => boolean, chosen?: (scheme: string) => void): LinkChoiceCommands {
  return {
    handle: (request) => {
      if (request.type !== 'setLinkChoice') return undefined
      const { scheme, choice, id } = request
      if (!isText(scheme, MAX_KEY_LENGTH) || !isChoice(choice) || !(id === undefined || isText(id, MAX_ID_LENGTH))) return INVALID
      // A scheme the gate never hands to a program or an app has no choice to set, whatever rows a registry file holds for it.
      if (!isHandableScheme(scheme)) return { ok: false, reason: 'unknown-entry' }
      if (choice !== 'orivon' && id !== undefined) return INVALID
      const named = id === undefined ? undefined : entriesOf(service.entries(), 'link-scheme', scheme).find((row) => row.id === id)
      if (named !== undefined && turnedOff(named)) return TURNED_OFF
      const result = service.change((entries) => setLinkChoice(entries, { scheme, choice, id }, turnedOff))
      if (!result.ok) return { ok: false, reason: result.reason }
      chosen?.(scheme)
      return { ok: true }
    }
  }
}
