// Registered in `../shell/shell-installers.ts`: in a test build, the global that reads and writes a site's storage
// through the hidden storage document. An ordinary build installs nothing.
import type { ShellInstaller } from '../shell/shell-installers.js'
import { installSiteStorageSeamGlobal } from './site-storage-test-seam.js'

export const installSiteStorageSeam: ShellInstaller = {
  name: 'site-storage-seam',
  install: () => { installSiteStorageSeamGlobal() }
}
