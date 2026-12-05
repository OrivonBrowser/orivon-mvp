// The document of the package's Swarm node: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { SWARM_NODE_NAME, SWARM_NODE_SCRIPT_PATH, SWARM_READER_NAME, SWARM_READER_SCRIPT_PATH } from './declaration.js'

export const SWARM_NODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${SWARM_NODE_NAME}</title>
<script src="${SWARM_NODE_SCRIPT_PATH}"></script>
`

/** The document of the reader of `bzz://`: the same, for the page that answers `PROTOCOL_0_1`. */
export const SWARM_READER_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${SWARM_READER_NAME}</title>
<script src="${SWARM_READER_SCRIPT_PATH}"></script>
`
