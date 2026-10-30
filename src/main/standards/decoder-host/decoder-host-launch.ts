// What the decoder host needs from Electron, in one place: the utility process it is forked as (through the host fork, so what it prints reaches the log) and its stop at quit.

import { join } from 'node:path'
import { app } from 'electron'
import { hostForker } from '../../diagnostics/host-fork.js'
import { QUIET_HOST_LINES_PER_MINUTE } from '../../diagnostics/host-output.js'
import { DecoderHostSupervisor } from './decoder-host-supervisor.js'

/** The supervisor of the decoder host, stopped when the app quits. Nothing is forked until the first decode asks. */
export function createDecoderHost (): DecoderHostSupervisor {
  const supervisor = new DecoderHostSupervisor({
    fork: hostForker({ module: join(__dirname, 'decoder-host.js'), serviceName: 'Orivon decoder host', prefix: '[decoder-host]', linesPerMinute: QUIET_HOST_LINES_PER_MINUTE, unlimited: process.env['ORIVON_DECODER_HOST_LOG'] === '1' }),
    config: () => ({}),
    events: { down: (reason, restarting) => { console.error(`[decoder-host] ${reason}${restarting ? ', restarting' : ''}`) } }
  })
  app.on('will-quit', () => { supervisor.stop() })
  return supervisor
}
