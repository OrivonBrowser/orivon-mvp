// What the panel's empty conversation says the agent will do, by the mode the person put it in. Manual's is the one the page opens with; the other three are
// the same start and the mode in the browser's own words (`MODE_WORDS`, the lines the mode picker shows), so the panel never says the agent asks where it does not.
import type { AgentMode } from '../../../contracts/index.js'
import { MODE_WORDS } from '../../../standards/agent-modes.js'

const START = 'Write a message. The agent asks the AI model you connected and answers here.'
const USES = 'It uses only what you allowed it'

/** The text of the empty conversation in `mode`. */
export const emptyLine = (mode: AgentMode): string =>
  mode === 'manual' ? `${START} ${USES}, and asks you before it writes, spends or acts as you.` : `${START} ${USES}. Mode: ${MODE_WORDS[mode].label}. ${MODE_WORDS[mode].line}`
