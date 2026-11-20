// The part of the integrations domain's dependencies that lets the Unpacked view act: the setting that turns the feature on, the folder picker over the window of the tab that
// asked, and the question's tab. The folders themselves are the slot the install's subsystem fills once the install starts, so they are read at each ask.
import { dialogCallerFor } from '../install/dialog-caller.js'
import type { SubsystemContext } from '../registry.js'
import { unpackedSlot } from '../registry-unpacked.js'
import { pickFolder } from '../shell/file-dialogs.js'
import type { ShellServices } from '../shell/shell-services.js'
import { folderNameFor } from './unpacked-commands.js'
import type { UnpackedCommandDeps } from './unpacked-commands.js'

export function unpackedDeps (ctx: SubsystemContext, services: ShellServices): UnpackedCommandDeps {
  return {
    unpacked: {
      runner: () => unpackedSlot.get(ctx),
      on: () => services.settings.get('developer.unpackedIntegrations'),
      setOn: (on) => services.settings.set('developer.unpackedIntegrations', on).ok,
      pickFolder: async (caller) => await pickFolder(services.windows.findOwner(caller.contents)?.window, {}),
      questionCaller: (caller) => dialogCallerFor(caller.contents, (sender) => ctx.windowForSender?.(sender as never))
    }
  }
}

/** The name of the folder an unpacked origin is served from, for where a row draws its site; undefined for an origin no folder is written down for. */
export function unpackedFolderName (ctx: SubsystemContext): (origin: string) => string | undefined {
  return (origin) => folderNameFor(unpackedSlot.get(ctx), origin)
}
