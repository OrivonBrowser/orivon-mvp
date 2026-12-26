// Carries calls and events between the extensions of one session and the main process: who may call what, who hears what.
import type { Session } from 'electron'
import type { MessageRouter } from './types.js'

export function createMessageRouter (session: Session): MessageRouter {
  void session
  throw new Error('not built yet')
}
