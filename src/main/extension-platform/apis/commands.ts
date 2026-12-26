// `chrome.commands`: a key the person pressed reaches its extension.
import type { Commands, PlatformCore, TabDetailsSource } from '../types.js'

export function installCommands (core: PlatformCore, details: TabDetailsSource): Commands {
  void core; void details
  throw new Error('not built yet')
}
