// Registered in `./shell-installers.ts`: keeps a page-opened tab's slot in `pageOpenedTabs` when the shell swaps the
// tab's web contents (a move to another session, a tab put to sleep), so the bound counts tabs, not web contents.
import { pageOpenedTabs } from './popups.js'
import type { ShellInstaller } from './shell-installers.js'

export const installPageTabs: ShellInstaller = {
  name: 'page-tabs',
  install: (_app, services) => {
    services.tabLifecycle.subscribe({ viewReplaced: (old, next) => { pageOpenedTabs.moved(old, next) } })
  }
}
