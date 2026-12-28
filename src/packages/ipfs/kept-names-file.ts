// The names sites keep put again, which an earlier version wrote in the profile (`ipfs-kept-names.json`), and how they are carried into the node's page once: the path the browser's offer lists them under and the file of the profile that records how far the move went.
// Apart from `main/` and `node/` because both read it. Plain TypeScript.
/** The earlier file, in the profile's folder. */
export const KEPT_NAMES_FILE = 'ipfs-kept-names.json'
/** The path the offer lists the carried names under: one file the page reads and confirms at its size. */
export const KEPT_NAMES_CARRY_PATH = 'kept-names-carry.json'
/** The file of the profile that records how far the move went. */
export const KEPT_NAMES_CARRY_STATE = 'carried-ipfs-kept-names.json'
/** The version of the file the offer holds. */
export const KEPT_NAMES_CARRY_VERSION = 1
