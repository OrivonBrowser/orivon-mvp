// The principals that made a lasting address in the node, which an earlier version wrote in the profile (`keyed-principals.json`: the principals, and those whose addresses a Delete asked to remove and could not), and
// how they are carried once: the path the browser's offer lists the ended ids under and the file of the profile that records how far the move went. Apart from `main/` and `node/` because both read it. Plain TypeScript.
/** The earlier file, in the profile's folder. */
export const KEYED_PRINCIPALS_FILE = 'keyed-principals.json'
/** The path the offer lists the ids a Delete ended under: one file the page reads and confirms at its size. */
export const KEYED_CARRY_PATH = 'keyed-principals-carry.json'
/** The file of the profile that records how far the move went. */
export const KEYED_CARRY_STATE = 'carried-ipfs-keyed-principals.json'
/** The version of the file the offer holds. */
export const KEYED_CARRY_VERSION = 1
