// Wires scheme routing (d-0596) to the running shell once it exists: the apps come from the broker, the choices from
// the profile, the questions from the panel, the tabs from the window registry, the links a row reads in place from the feature that opens what they ask. Publishes the host the control channel reads (`ctx.schemeHost`) and hands the gate its routing.
// Tied to Electron through what it is given.
import type { BaseWindow, WebContents } from 'electron'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { configureLinkRouting } from '../sessions/permission-gate.js'
import type { SubsystemContext } from '../registry.js'
import { publishSchemeHost } from '../registry.js'
import { chooseLinkApp, confirmSchemeDefault, tellLinkChoice } from '../shell/external-link-prompt.js'
import type { ShellServices } from '../shell/shell-services.js'
import { declaredHandlers, declaresLinkScheme } from '../integrations/link-scheme-rows.js'
import { takeActivation } from '../tab-marks/marks-signal.js'
import { createAppDirectory } from './app-directory.js'
import type { InPlaceLinks } from './in-place-links.js'
import { OpenUrlQueue } from './open-url-queue.js'
import { createSchemeRouting } from './scheme-routing.js'
import { showApp } from './show-app.js'

export function installSchemeRouting (ctx: SubsystemContext, shell: Pick<ShellServices, 'schemeChoices' | 'windows'>, inPlace?: InPlaceLinks): void {
  // Read at every call: a row the person turns off or removes, or Orivon revokes, stops counting at once.
  const entries = (): readonly IntegrationEntry[] => ctx.integrations?.entries() ?? []
  const revocationOf = (entry: IntegrationEntry): string | undefined => ctx.integrations?.revocationOf(entry)
  const { routing, host } = createSchemeRouting<BaseWindow>({
    apps: createAppDirectory(() => ctx.broker, (scheme) => declaredHandlers(entries(), scheme, revocationOf), (origin) => declaresLinkScheme(entries(), origin, undefined, revocationOf)),
    choices: shell.schemeChoices,
    queue: new OpenUrlQueue(),
    chooseApp: async (_window, question, apps, tab) => await chooseLinkApp({ contents: tab }, question, apps),
    confirmDefault: async (tab, question) => await confirmSchemeDefault({ contents: tab }, question),
    tell: async (tab, words) => { await tellLinkChoice({ contents: tab }, words) },
    showApp: (origin, from) => showApp(shell.windows, origin, from),
    takeActivation: (tab) => takeActivation(tab as unknown as WebContents),
    entries,
    revocationOf,
    inPlace
  })
  publishSchemeHost(ctx, host)
  configureLinkRouting(routing)
}
