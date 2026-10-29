// Wires the confirmation sheet to this process's windows once the shell's services exist.
import type { ShellInstaller } from '../shell-installers.js'
import { installConfirmTestHook } from './dev-confirm-hook.js'

export const installConfirmations: ShellInstaller = {
  name: 'confirmations',
  install: (_app, services) => {
    installConfirmTestHook(services.windows)
  }
}
