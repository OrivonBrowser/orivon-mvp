// The names the node's key is kept under in its data directory. A file of their own, so a page that writes the node's arguments and YAML loads no Node module.

export const KEYS_DIR = 'keys'
export const KEYSTORE_FILE = 'swarm.key'
/** The folder, beside the node's state, that holds the identity of a run whose key cannot be kept. */
export const SESSION_DIR = 'session'
/** What the node writes its key to, in plain hex, when it finds no keystore: `identity.json` (the key, the overlay's nonce and the libp2p keypair) and `signing.key`. */
export const PLAIN_KEY_FILES = ['identity.json', 'signing.key'] as const
