// Puts the question a site's spent daily limit raises into this process: the tab it is drawn over, the shell question that draws it, and the setters the
// Settings page uses to change the limit. Called once by `install-standards.ts`. Tied to Electron through `webContents` and the question panel.
import { onDocumentReplaced } from '../../../broker/transport/page-leaving.js'
import { webContents } from 'electron'
import type { SubsystemContext } from '../../registry.js'
import { setSiteLimitReader } from '../../diagnostics/site-limit-hook.js'
import { askQuestion } from '../../shell/question/ask-question.js'
import type { WindowRegistry } from '../../shell/window-registry.js'
import { budgetSettings } from '../budget-rows.js'
import { siteThroughSettings } from '../site-through-settings.js'
import type { StandardsService } from '../standards-service.js'
import { createSiteLimitQuestions } from './site-limit-question.js'

/** Where Settings shows the sites that use permissions, each with its daily limits. */
const WEB3SITES_IN_SETTINGS = '/apps#web3sites-permissions'

/** The live contents of the tab with this id, or undefined when it is gone. */
function tabOf (sender: number): Electron.WebContents | undefined {
  const contents = webContents.fromId(sender)
  return contents === undefined || contents.isDestroyed() ? undefined : contents
}

export function installSiteLimit (ctx: SubsystemContext, standards: StandardsService, windows: Pick<WindowRegistry, 'findOwner'>): void {
  const titleOf = (code: string): string | undefined => standards.view.describe(code)?.title
  // The Settings page's own setters, read at each use: the broker starts after the standards.
  const own = budgetSettings(() => ctx.broker, titleOf)
  const through = siteThroughSettings(ctx)
  const questions = createSiteLimitQuestions({
    ask: async (sender, spec, signal, hooks) => {
      const contents = tabOf(sender)
      if (contents === undefined) return undefined
      // The panel ends a question on a new page or a closed tab as it ends one on Escape; only the first two are told apart here, by watching the tab first.
      let left = false
      const leave = (): void => { left = true }
      const unwatch = onDocumentReplaced(contents, leave)
      contents.once('destroyed', leave)
      try {
        const result = await askQuestion({ contents }, spec, { signal, endOnNavigation: true, onShown: hooks.shown, onLink: hooks.link })
        return left ? undefined : result
      } finally {
        unwatch()
        contents.removeListener('destroyed', leave)
      }
    },
    changeOwn: own.set,
    changeThrough: through.set,
    metered: (code, group) => {
      const view = standards.view.describe(code)
      const words = view?.groups.find((candidate) => candidate.id === group)?.words
      const unit = standards.view.meterOf(code, group)?.unit
      return view === null || view === undefined || words === undefined || unit === undefined ? undefined : { title: view.title, words, unit }
    },
    isWeb3site: (site) => ctx.broker?.app.isRegisteredSync(site) === true,
    integrationNamed: (principal) => ctx.integrations?.entries().find((entry) => entry.principal === principal)?.name,
    openSettings: (sender) => {
      const contents = tabOf(sender)
      if (contents !== undefined) windows.findOwner(contents)?.tabs.openInternal('settings', WEB3SITES_IN_SETTINGS)
    },
    now: Date.now
  })
  setSiteLimitReader(questions.counts)
  standards.askSpentFrom(() => questions.ask)
}
