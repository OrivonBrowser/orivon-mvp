// Binds `askQuestion` to this process's windows once the shell's services exist.
import type { ShellInstaller } from '../shell-installers.js'
import { bindAskQuestion, createAskQuestion } from './ask-question.js'
import { installQuestionTestHook } from './question-test-hook.js'

export const installQuestions: ShellInstaller = {
  name: 'questions',
  install: (_app, services) => {
    const ask = createAskQuestion({ windows: services.windows, kiosk: services.kiosk })
    bindAskQuestion(ask)
    installQuestionTestHook(ask)
  }
}
