// The document of the package's Swarm node: a hidden page that loads its script from the bundle and nothing from anywhere else.
import { SWARM_NODE_NAME, SWARM_NODE_SCRIPT_PATH } from './declaration.js'

export const SWARM_NODE_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>${SWARM_NODE_NAME}</title>
<script src="${SWARM_NODE_SCRIPT_PATH}"></script>
`
