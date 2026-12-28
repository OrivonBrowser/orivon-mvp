// Registered in `./shell-installers.ts`: an `orvint://GUI/<package.name>` link a page gave (`../sessions/gui-links.ts` decides whether the page
// pressed one) opens the GUI page of that package in front, in the window of the tab it came from. The page is the shell's own, so it is
// opened as the shell opens one, with no opener and nothing carried but the name.
import { INTERNAL_SCHEME } from '../pages/internal-pages.js'
import { configureGuiLinks } from '../sessions/permission-gate.js'
import { openBeside } from './open-beside.js'
import type { ShellInstaller } from './shell-installers.js'

export const installGuiLinks: ShellInstaller = {
  name: 'gui-links',
  install: (_app, services) => {
    configureGuiLinks((name, tab) => { openBeside(services.windows, `${INTERNAL_SCHEME}://integrations/GUI/${name}`, tab) })
  }
}
