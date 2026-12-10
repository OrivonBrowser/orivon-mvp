// What an earlier version of the browser kept of whether the IPFS node held something it announces or names (`ipfs-publishing.json`), and how it is carried into the node's page once: the path the browser's offer lists it under
// and the file of the profile that records how far the move went. Apart from `main/` and `node/` because both read it. Plain TypeScript.
/** The earlier file, in the profile's folder: a version and one boolean. */
export const PUBLISHING_FILE = 'ipfs-publishing.json'
/** The path the offer lists the carried word under: one file the page reads and confirms at its size. */
export const PUBLISHING_CARRY_PATH = 'publishing-carry.json'
/** The file of the profile that records how far the move went. */
export const PUBLISHING_CARRY_STATE = 'carried-ipfs-publishing.json'
/** The version of the file the offer holds. */
export const PUBLISHING_CARRY_VERSION = 1
