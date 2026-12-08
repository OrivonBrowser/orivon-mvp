// The words and the panel of the question ./ask-connect.ts puts: "may this integration connect to this one address?". Worded as every grant
// question is (./grant-prompt-render.ts's `describeGrantRequest`, so a home-network or loopback address reads as such and its risk is the
// risk table's for that pattern), with one line that says the integration is asking while it runs. An integration holds no tab, so the question
// is drawn in the tab in front (./ask-caller.ts), and nothing is held where it is: the page that stands there is not the one asking.
import { describeGrantRequest } from './grant-prompt-render.js'
import { askCaller } from './ask-caller.js'
import { shownGrantRisk } from './grant-level.js'
import { needsDoublePress } from './risk-scale.js'
import type { ConnectAskBroker, ConnectConsent } from './ask-connect.js'
import { parsePrincipal } from '../../broker/policy/principal.js'

/** The line the question carries beside the usual words of a grant. */
export const ASKED_AT_USE_LINE = 'It is asking now, while it runs. Allowing adds this one address and nothing else.'

/**
 * The question for one pattern of one integration. Fails closed, drawing nothing, for a principal that is not an integration's or whose manifest cannot be
 * read: a person is never asked to approve what this question cannot describe.
 */
export function createConnectPrompt (broker: Pick<ConnectAskBroker, 'app'>): ConnectConsent {
  return async (principal, pattern, abandoned) => {
    const parsed = parsePrincipal(principal)
    if (parsed?.kind !== 'integration') return false
    let manifest
    try {
      manifest = await broker.app.manifest(principal)
    } catch {
      return false
    }
    const content = describeGrantRequest(parsed.origin, manifest, 'tcp.connect', [pattern])
    // The origin stays the last line of the detail, where a person's eye lands before the buttons (`describeGrantRequest`'s own order).
    const lines = content.detail.split('\n')
    const detail = [...lines.slice(0, -1), ASKED_AT_USE_LINE, ...lines.slice(-1)].join('\n')
    const { risk } = shownGrantRisk('tcp.connect', [pattern], undefined)
    const { response, clicked } = await askCaller(undefined, {
      kind: 'consent',
      origin: content.title,
      warning: content.warning,
      title: content.title,
      message: content.message,
      detail,
      risk,
      buttons: ['Allow', 'Deny'],
      cancelId: 1,
      guarded: [0],
      // A high or severe grant is confirmed by pressing twice, as every grant of that level is.
      ...(needsDoublePress([risk]) ? { doublePress: [0], doublePressNote: `Press Allow twice: this is a ${risk}-risk grant.` } : {}),
      focus: 'dialog'
    }, abandoned)
    if (response === 0) return true
    return clicked === true ? 'denied' : false
  }
}
