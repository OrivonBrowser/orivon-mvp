// The switch of the built-in "Saved passwords" Account: the `builtin:saved-passwords` row of the integrations. Whatever offers,
// counts or reveals a saved login reads it at each call, so switched off the store is not used to sign in anywhere.
import { VAULT_ENTRY_ID } from '../integrations/builtins/passwords.js'
import type { SubsystemContext } from '../registry.js'

export interface SavedPasswordsSwitch {
  readonly on: () => boolean
  /** Told when any integration's row changed. */
  readonly onChange: (listener: () => void) => () => void
}

/** `integrations` is read at each call: the registry is published after the services that hold this. */
export function savedPasswordsSwitch (integrations: () => SubsystemContext['integrations']): SavedPasswordsSwitch {
  return {
    on: () => integrations()?.entries().some((row) => row.id === VAULT_ENTRY_ID && row.state === 'on') === true,
    onChange: (listener) => integrations()?.onChange(listener) ?? (() => {})
  }
}
