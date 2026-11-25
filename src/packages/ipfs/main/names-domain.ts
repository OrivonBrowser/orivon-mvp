// What the IPFS package's page may ask about the names pages read: whether the browser keeps them findable, how many it keeps now, whether its IPFS node is in use,
// and to turn the keeping on or off. A command that is not `view` or `keep` with a switch is not answered, as every internal domain does for a shape it does not know.

import type { InternalDomain } from '../../../main/pages/internal-ipc.js'
import type { SettingsStore } from '../../../main/settings/settings-store.js'

/** Where the page's facts come from, so the domain holds no part of the browser itself. */
export interface NamesInputs {
  readonly settings: Pick<SettingsStore, 'get' | 'set' | 'onChange'>
  /** The IPFS node's facts in the verifier's view: undefined while its row is Off and the node is not in use. */
  readonly node: () => { readonly keptNames: number } | undefined
  /** Runs `listener` whenever what the verifier shows may have changed. */
  readonly onChange: (listener: () => void) => void
}

export interface NamesView {
  /** The person's switch. */
  readonly keep: boolean
  /** The names kept findable now: none while the node is not running. */
  readonly kept: number
  /** Whether the node Orivon runs is in use: with it off, nothing is kept. */
  readonly nodeInUse: boolean
}

const KEY = 'web3.ipfsKeepReadNames'

export function namesView ({ settings, node }: NamesInputs): NamesView {
  const facts = node()
  return { keep: settings.get(KEY), kept: facts?.keptNames ?? 0, nodeInUse: facts !== undefined }
}

/** `changed` is told the view whenever it differs from the one it was last told. */
export function namesDomain (inputs: NamesInputs, changed: (view: NamesView) => void): InternalDomain {
  let told = JSON.stringify(namesView(inputs))
  const tell = (): void => {
    const view = namesView(inputs)
    const text = JSON.stringify(view)
    if (text === told) return
    told = text
    changed(view)
  }
  inputs.onChange(tell)
  inputs.settings.onChange((change) => { if (change.key === KEY) tell() })
  return {
    pages: ['package-gui'],
    handle: async (command) => {
      const { type, on } = typeof command === 'object' && command !== null ? command as { type?: unknown, on?: unknown } : {}
      if (type === 'keep' && typeof on === 'boolean') {
        if (!inputs.settings.set(KEY, on).ok) return { ok: false }
        tell()
      } else if (type !== 'view') return undefined
      return namesView(inputs)
    }
  }
}
