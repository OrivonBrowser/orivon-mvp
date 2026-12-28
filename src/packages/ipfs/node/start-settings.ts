// What the person's own settings put in a start of the node: the relay they named for publishing, and that announcing is off. The component takes them as arguments, so a node
// that runs is started again when a setting turned on the package's page no longer matches what it started with.
import type { NodeValues } from '../node-values.js'
import { keepAnnouncedOptions, relayOptions } from './relay.js'

export interface StartSettings {
  /** The options of the next start, read from the settings now. */
  readonly take: () => Readonly<Record<string, string>>
  /** A setting may have changed: a node that started with other options is started again. */
  readonly changed: (restart: () => Promise<void>) => void
}

export function createStartSettings (view: () => NodeValues): StartSettings {
  let started: string | undefined
  const read = (): Readonly<Record<string, string>> => ({ ...relayOptions(view().publishRelay), ...keepAnnouncedOptions(view().keepAnnounced) })
  return {
    take: () => {
      const options = read()
      started = JSON.stringify(options)
      return options
    },
    // A restart that fails leaves the node stopped, and its next connection starts it with what the settings say then.
    changed: (restart) => {
      if (started !== undefined && JSON.stringify(read()) !== started) restart().catch(() => {})
    }
  }
}
