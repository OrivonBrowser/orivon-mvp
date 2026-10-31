// What the account signer needs from Electron, in one place: the utility process it is forked as, through the host fork so
// what it prints reaches the log, and its end when the app quits. Nothing is forked until the first signature asks.
import { join } from 'node:path'
import { app } from 'electron'
import { SIGNER_SERVICE_NAME } from '../../protocols/account-signer/protocol.js'
import { hostForker } from '../diagnostics/host-fork.js'
import { QUIET_HOST_LINES_PER_MINUTE } from '../diagnostics/host-output.js'
import { SignerSupervisor } from './signer-supervisor.js'

export function createSignerSupervisor (): SignerSupervisor {
  const supervisor = new SignerSupervisor({
    fork: hostForker({ module: join(__dirname, 'account-signer-host.js'), serviceName: SIGNER_SERVICE_NAME, prefix: '[account-signer]', linesPerMinute: QUIET_HOST_LINES_PER_MINUTE }),
    config: () => ({}),
    events: { down: (reason, restarting) => { console.error(`[account-signer] ${reason}${restarting ? ', restarting' : ''}`) } }
  })
  app.on('will-quit', () => { supervisor.stop() })
  return supervisor
}
