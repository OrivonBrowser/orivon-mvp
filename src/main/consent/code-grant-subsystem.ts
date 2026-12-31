// Wires the code-grant question into the running app: publishes `ctx.askCodeGrant`, the asker `orivon.use` puts its question
// through (`../registry.ts`, read live by `../../broker/transport/ipc.ts` on every `use.request`). Kept apart from
// `code-grant-request.ts` so that file stays free of the broker's and the standards' running instances, and from
// `code-grant-prompt.ts` so that file stays free of the context.
//
// REACHED FROM A REAL PAGE. The origin the question names is the one `use.request` took from `event.senderFrame`, never from
// the payload, and the caller is built from the sending WebContents; this file only closes over this process's one Broker.

import type { Subsystem, SubsystemContext } from '../registry.js'
import { publishAskCodeGrant } from '../registry.js'
import { publishHeldUse } from '../registry-held-use.js'
import { scoreLevelOverrideFor } from '../dev/score-levels.js'
import { extensionNamesForOrigin } from '../extensions/site-reach-runner.js'
import { hasOwnPartition } from '../shell/app-session.js'
import { tabIdOf, watchCaller } from './ask-caller.js'
import { codeFactsOf, connectionsRefresherOf } from './code-grant-facts.js'
import { createCodeGrantPrompt } from './code-grant-prompt.js'
import { createCodeGrantAsker } from './code-grant-request.js'
import { givenSitesOf } from './given-sites-wiring.js'
import { createHeldUse } from './held-use.js'
import { inSiteTabOf } from './hidden-page-wiring.js'
import { catalogueSheetSourceFor } from '../integrations/catalogue-sheet-source.js'
import { onTheFlySheetSourceFor } from '../integrations/on-the-fly-sheet-source.js'
import { missingProviderSheetFor } from './missing-provider-wiring.js'
import type { PendingGrantPrompts } from './request-grant.js'
import { softeningLookupFromContext } from './score-softening.js'
import { standardOffOf } from '../standards/standard-switch.js'
import { loadedUnderOrigin, onPlainHttp } from '../verifier/loaded-under-origin.js'
import { uncheckedSourceNow } from '../verifier/verifier-subsystem.js'
import { walletConnect } from '../wallet/connect-hook.js'

export const codeGrantSubsystem: Subsystem = {
  name: 'code-grant',
  afterReady: (ctx: SubsystemContext) => {
    if (ctx.broker === undefined) {
      throw new Error('code-grant subsystem requires ctx.broker -- check its position in subsystems.ts')
    }
    // A browser that holds no standards has nothing to ask about: `use.request` answers `unavailable` without one.
    const standards = ctx.standards
    if (standards === undefined) return
    const broker = ctx.broker
    const inTab = inSiteTabOf(ctx)
    // A grant the site holds is asked about again when a page that came over plain HTTP uses it, sheet or none, so this is published before the sheet below can end the setup.
    publishHeldUse(ctx, createHeldUse({ inTab, onPlainHttp, source: uncheckedSourceNow, off: standardOffOf(standards.view, () => ctx.integrations) }))
    // Listed fresh on every question, as `request-grant-subsystem.ts` does: a stale list would be the wrong list to show.
    const extensionsOnSite = async (origin: string): Promise<readonly string[]> => {
      const extensions = ctx.extensions
      return extensions === undefined ? [] : await extensionNamesForOrigin(extensions, origin, hasOwnPartition)
    }
    const factsOf = codeFactsOf(standards, (integration) => broker.use.budgets.holdings(integration))
    const show = givenSitesOf(ctx).use(createCodeGrantPrompt({ softeningFor: softeningLookupFromContext(ctx, scoreLevelOverrideFor), extensionsOnSite, refreshConnections: connectionsRefresherOf(standards), factsOf, isWeb3site: (origin) => broker.app.isRegisteredSync(origin), wallet: walletConnect }))
    // Offered after the page has its answer, for a code the person allowed and nothing here provides: the site's own integration first, then what the catalogues list.
    const sheet = missingProviderSheetFor(ctx, [onTheFlySheetSourceFor(ctx), catalogueSheetSourceFor(ctx)])
    if (sheet === undefined) return
    // ONE map for the whole running app: two tabs of one site share a queue, so a site is never asked twice at once.
    const turns: PendingGrantPrompts = new Map()
    publishAskCodeGrant(ctx, createCodeGrantAsker({ plan: (origin, codes, groups) => broker.use.plan(origin, codes, groups), show, watch: watchCaller, inTab, turns, afterAllow: sheet.afterAllow, loadedUnder: async (origin, caller) => await loadedUnderOrigin(origin, tabIdOf(caller)) }))
  }
}
