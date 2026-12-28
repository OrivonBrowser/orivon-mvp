// Wires the confirmation sheet to this process's windows once the shell's services exist.
import type { ShellInstaller } from '../shell-installers.js'
import { moveTabHold, openConfirmation } from './ask-confirmation.js'
import { bindAskAnchored, createAskAnchored, openAnchorTab } from './confirm-anchor.js'
import { bindOpenForContents, createOpenForContents } from './confirm-for-contents.js'
import { installConfirmTestHook } from './dev-confirm-hook.js'

export const installConfirmations: ShellInstaller = {
  name: 'confirmations',
  install: (_app, services) => {
    bindAskAnchored(createAskAnchored({ windows: services.windows, isPrivate: () => services.isPrivate, open: openAnchorTab, ask: openConfirmation }))
    bindOpenForContents(createOpenForContents({ windows: services.windows, open: openConfirmation }))
    services.tabLifecycle.subscribe({ viewReplaced: (old, next) => { moveTabHold(old, next) } })
    installConfirmTestHook(services.windows)
  }
}
