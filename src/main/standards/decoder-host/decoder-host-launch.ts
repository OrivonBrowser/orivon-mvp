// What the decoder host needs from Electron, in one place: the utility process it is forked as and its stop at quit.

import { join } from 'node:path'
import { app, utilityProcess } from 'electron'
import { DecoderHostSupervisor } from './decoder-host-supervisor.js'

/** The supervisor of the decoder host, stopped when the app quits. Nothing is forked until the first decode asks. */
export function createDecoderHost (): DecoderHostSupervisor {
  const supervisor = new DecoderHostSupervisor({
    fork: () => utilityProcess.fork(join(__dirname, 'decoder-host.js'), [], { serviceName: 'Orivon decoder host' }),
    config: () => ({}),
    events: { down: (reason, restarting) => { console.error(`[decoder-host] ${reason}${restarting ? ', restarting' : ''}`) } }
  })
  app.on('will-quit', () => { supervisor.stop() })
  return supervisor
}
