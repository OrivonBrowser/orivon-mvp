// Registered in `../shell/shell-installers.ts`: in a test build, the global that opens the seal probe in a sealed host and in a
// control session. An ordinary build installs nothing.
import type { ShellInstaller } from '../shell/shell-installers.js'
import { installSealSeamGlobal } from './seal-test-seam.js'

export const installIntegrationHostSealSeam: ShellInstaller = {
  name: 'integration-host-seal-seam',
  install: (_app, _services, ctx) => {
    installSealSeamGlobal((target) => {
      const routes = ctx.routes
      if (routes === undefined) throw new Error('the routes are not started')
      return routes.controller.tunnelOf(target)
    })
  }
}
