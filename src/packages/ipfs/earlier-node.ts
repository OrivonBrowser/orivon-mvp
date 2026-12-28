// What an earlier version of the browser kept of the IPFS node in the profile, and the names the listing's carries and the node's page both use for it. The repository is a folder of the
// profile, its keys are sealed with a secret kept in a credential file beside it, and the state file records how far the move into the node's page went. Plain constants, so the build's
// list of packets reads them in plain Node.

/** The folder of the profile that held the node's repository. */
export const EARLIER_NODE_FOLDER = 'ipfs-node'
/** The credential file that held the secret which sealed the repository's keys, and the id of that secret in it. */
export const EARLIER_NODE_KEY_FILE = 'ipfs-node-key.json'
export const EARLIER_NODE_KEY_ID = 'ipfs-node-keys'
/** The carry's name for that secret (`<vault file>#<id>`), which the node's page is offered sealed under this name. */
export const EARLIER_NODE_KEY = `${EARLIER_NODE_KEY_FILE}#${EARLIER_NODE_KEY_ID}`
/** The file of the profile that records how far the move went. */
export const EARLIER_NODE_STATE = 'ipfs-node-move.json'
