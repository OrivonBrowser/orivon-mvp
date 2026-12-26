// The tabs and windows of one session, and which tab is in front of each window.
import type { Session } from 'electron'
import type { HostCallbacks, TabRecord } from './types.js'

export function createTabRecord (session: Session, host: HostCallbacks): TabRecord {
  void session; void host
  throw new Error('not built yet')
}
