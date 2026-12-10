// The name of the file the package keeps the node's settings in, in the profile's `package-preferences/` folder, and the path the listing's carry gives it. Apart from the code that reads and writes it because the package's listing names it, and the
// build reads the listing in plain Node.
export const NODE_SETTINGS_FILE = 'ipfs-node-settings.json'
/** Where an earlier version kept the file under the profile, which the carry lends the node's page once and which its offer lists under this path. */
export const NODE_SETTINGS_CARRY = `package-preferences/${NODE_SETTINGS_FILE}`
/** The file of the profile that records how far the move of the settings file went. */
export const NODE_SETTINGS_STATE = 'ipfs-node-settings-move.json'

/**
 * The keys of the browser's settings file under which an earlier version kept the node's settings and the choice of opening a port on the router. The listing carries each to the node's page once;
 * the browser offers the value of each the file holds under the same key, as JSON text, and the page keeps it only where it holds no value of its own.
 */
export const EARLIER_SETTING_KEYS = {
  lookupService: 'web3.ipfsLookupService',
  publishRelay: 'web3.ipfsPublishRelay',
  keepAnnounced: 'web3.ipfsKeepAnnounced',
  openPort: 'web3.ipfsOpenPort'
} as const
/** The file of the profile that records how far the move of those settings went: a move of its own, so a profile whose settings file was carried before still gets them. */
export const EARLIER_SETTINGS_STATE = 'ipfs-node-earlier-settings-move.json'
