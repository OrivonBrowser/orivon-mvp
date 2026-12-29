// What a shim's calls that wait on one another are keyed by: the document the calls came from. A page that replaced it (a reload, a link) never joins a question
// or a notice the page before it left open, even when that one cannot end for a provider that ignores its own end. A caller with no document is keyed by its tab.
import type { CodeGrantCaller } from '../../broker/use-contracts.js'

export const pageKeyOf = (caller: CodeGrantCaller): unknown => caller.document ?? caller.id
