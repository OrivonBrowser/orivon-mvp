// The name of the file the package keeps the node's settings in, in the profile's `package-preferences/` folder, and the path the listing's carry gives it. Apart from the code that reads and writes it because the package's listing names it, and the
// build reads the listing in plain Node.
export const NODE_SETTINGS_FILE = 'ipfs-node-settings.json'
/** Where an earlier version kept the file under the profile, which the carry lends the node's page once and which its offer lists under this path. */
export const NODE_SETTINGS_CARRY = `package-preferences/${NODE_SETTINGS_FILE}`
/** The file of the profile that records how far the move of the settings file went. */
export const NODE_SETTINGS_STATE = 'ipfs-node-settings-move.json'
