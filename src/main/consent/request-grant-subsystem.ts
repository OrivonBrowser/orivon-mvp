// Wires ./request-grant.ts's transport-agnostic mechanism into the running
// app: publishes a bound `requestGrant` onto SubsystemContext (registry.ts),
// closing over THIS process's one Broker and the rendered dialog prompt
// (./request-grant-prompt.ts). Kept apart from request-grant.ts itself,
// which stays free of any Electron import (that file's own header) --
// importing electron here, instead, is what would otherwise force every
// plain-vitest unit test of the pure mechanism to mock it.
//
// REACHED FROM A REAL PAGE. `../broker/transport/ipc.ts`'s
// `app.requestGrant` control case turns a page's
// `window.orivon.app.requestGrant(...)` into a call here, with the origin
// taken from `event.senderFrame` and never from the payload (T3). That
// origin argument is the whole security boundary of this seam: a page that
// could name its own origin could grant itself anything.

import type { Subsystem, SubsystemContext } from '../registry.js'
import { publishRequestGrant } from '../registry.js'
import { requestGrant } from './request-grant.js'
import type { PendingGrantPrompts, PendingGrantRequests } from './request-grant.js'
import { createGrantPrompt } from './request-grant-prompt.js'
import { inSiteTabOf } from './hidden-page-wiring.js'
import { scoreLevelOverrideFor } from '../dev/score-levels.js'
import { softeningLookupFromContext } from './score-softening.js'
import { extensionNamesForOrigin } from '../extensions/site-reach-runner.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { join } from 'node:path'
import { fail } from '../../broker/errors.js'
import { FirstPromptNote, installFirstPromptNote } from './first-prompt-note.js'

export const requestGrantSubsystem: Subsystem = {
  name: 'request-grant',
  afterReady: (ctx: SubsystemContext) => {
    if (ctx.broker === undefined) {
      throw new Error('request-grant subsystem requires ctx.broker -- check its position in subsystems.ts')
    }
    const broker = ctx.broker
    // The same softening as app-install-subsystem.ts: a developer override, or what the site's Web3 Score allows.
    // The extensions disclosure (docs/planning/extensions-exploration.md): listed
    // fresh from ctx.extensions on every prompt, never cached -- extensions
    // are installed and enabled far less often than a grant prompt fires,
    // but a stale list would still be the wrong list to show. extensionsSubsystem
    // runs before this one (../subsystems.ts), so ctx.extensions is already
    // published by the time a real page can trigger a prompt.
    const extensionsOnSite = async (origin: string): Promise<readonly string[]> => {
      const extensions = ctx.extensions
      return extensions === undefined ? [] : await extensionNamesForOrigin(extensions, origin, isOriginServedFromCacheSync)
    }
    // The same note app-install-subsystem.ts installs: the first question of a profile, from either, carries the line.
    installFirstPromptNote(new FirstPromptNote(ctx.privateSession ? null : join(ctx.app.getPath('userData'), 'consent-notes.json')))
    const consent = createGrantPrompt(broker, softeningLookupFromContext(ctx, scoreLevelOverrideFor), extensionsOnSite)
    // ONE map for this running app's whole lifetime: every app.requestGrant
    // call, from any tab, shares it, so a burst of concurrent calls asking
    // for the same capability gets one dialog, not one per call -- see
    // PendingGrantRequests's own doc (./request-grant.js).
    const pending: PendingGrantRequests = new Map()
    // A second map, also for this running app's whole lifetime: serialises
    // the dialog itself across DIFFERENT capabilities of the same origin, so
    // a page cannot stack one dialog per capability it asks for at once --
    // see PendingGrantPrompts's own doc.
    const prompts: PendingGrantPrompts = new Map()
    // A forked child asks from a page nobody sees: its question is drawn in the site's own tab, and refused when the site has none.
    const inTab = inSiteTabOf(ctx)
    publishRequestGrant(ctx, async (origin, request, requester, abandoned) => {
      const caller = requester === undefined ? undefined : inTab(origin, requester)
      if (requester !== undefined && caller === undefined) throw fail('closed', 'no tab of this site is open to ask in')
      return await requestGrant(broker, consent, origin, request, pending, caller, prompts, abandoned)
    })
  }
}
