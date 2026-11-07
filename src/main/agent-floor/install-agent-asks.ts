// Registered in `../shell/shell-installers.ts`: seats the two questions the floors of an AI agent ask the person, over the shell's windows.
import { openConfirmation } from '../shell/confirm-sheet/ask-confirmation.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { seatAgentAsks } from './seat.js'
import { createShellAgentAsks } from './shell-asks.js'

export const installAgentAsks: ShellInstaller = {
  name: 'agent-asks',
  install: (_app, services) => {
    seatAgentAsks(createShellAgentAsks({ focused: () => services.windows.focused(), ask: askQuestion, open: openConfirmation }))
  }
}
