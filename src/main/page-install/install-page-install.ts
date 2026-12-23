// Registered in `../shell/shell-installers.ts`: a page's request to install a package (`orivon.integrations.install`) is answered by the host
// built here, which reads the person's own press and the tab from the shell and the install from the integrations. The host is published to the
// control channel, which reads it at the moment of the call.
// Tied to Electron through what it is given.
import type { WebContents } from 'electron'
import { dialogCallerFor } from '../install/dialog-caller.js'
import { verifierCanonical } from '../verifier/verifier-subsystem.js'
import { publishInstallHost } from '../registry-browser-reads.js'
import { noteReadFor } from '../route/tab-tunnel.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { sitePopups } from '../site-settings/site-popups.js'
import { showInstalledBubble } from './install-bubble-overlay.js'
import { askInstallSheet } from './install-sheet-overlay.js'
import { createPageInstallHost } from './page-install-host.js'
import { installSheetTestHook } from './sheet-test-hook.js'

export const installPageInstall: ShellInstaller = {
  name: 'page-install',
  install: (_app, services, ctx) => {
    installSheetTestHook(services.windows)
    publishInstallHost(ctx, createPageInstallHost({
      privateSession: services.isPrivate,
      tabOf: (sender) => services.windows.findTab(sender as WebContents) ?? undefined,
      personInput: (tab) => sitePopups.personInput(tab as WebContents),
      spendInput: (tab) => sitePopups.spendInput(tab as WebContents),
      installer: () => ctx.integrationInstall,
      callerFor: (sender) => dialogCallerFor(sender as WebContents, (found) => ctx.windowForSender?.(found as WebContents)),
      // `did-navigate` is a main frame's commit of another document (a reload too) and is not sent for a hash change or `pushState`.
      watch: (sender, onLeave) => {
        const contents = sender as WebContents
        contents.on('did-navigate', onLeave)
        contents.on('destroyed', onLeave)
        return () => {
          if (contents.isDestroyed()) return
          contents.removeListener('did-navigate', onLeave)
          contents.removeListener('destroyed', onLeave)
        }
      },
      ask: askInstallSheet,
      tell: showInstalledBubble,
      spell: verifierCanonical,
      readFor: (origin, sender) => { noteReadFor(origin, (sender as WebContents).id) }
    }))
  }
}
