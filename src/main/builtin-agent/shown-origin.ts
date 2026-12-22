// How a question names the agent that comes with the browser: by its name and by the fact that it comes with Orivon, never by the reserved origin it is
// served from, which names no website. Any other origin is shown as it is.
import { AGENT_NAME, AGENT_ORIGIN } from '../../packages/agent/integration/declaration.js'

/** The words that say the agent is the browser's own. */
export const COMES_WITH = 'comes with Orivon'

/** The agent in a header or in a line that names a site: `Orivon AI agent (comes with Orivon)`. */
export const AGENT_SHOWN = `${AGENT_NAME} (${COMES_WITH})`

/** `origin` as a question shows it. */
export const shownOrigin = (origin: string): string => origin === AGENT_ORIGIN ? AGENT_SHOWN : origin
