// The types of the order a person sets for loading a name. The functions
// that read and change it live beside the settings that store it.

/** How a row treats a record of its type: loads it, stops the walk to ask the person, or is skipped. */
export type LoadMode = 'on' | 'ask' | 'off'

/** One source of content, in the person's order. */
export interface LoadRow {
  readonly id: string
  readonly mode: LoadMode
}

/** The rows every build has, in the order a new profile starts with. */
export const BUILTIN_ROW_IDS = ['owner', 'ipfs-node', 'swarm-node', 'ipfs-gateways', 'https', 'http'] as const
