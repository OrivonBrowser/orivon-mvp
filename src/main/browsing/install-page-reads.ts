// Installs what a page reads the browser's own verdicts and the web through: its score (`orivon.trust.websiteScore`), its marks (`orivon.trust.mark`, `<orivon-mark>`) and the reader
// of an address (`orivon.fetch`). Tied to Electron through the registry's context and the shell services it is handed.
import type { SubsystemContext } from '../registry.js'
import { publishPageMark, publishWebsiteMark } from '../registry-marks.js'
import { resultOf } from '../marks/mark-display.js'
import { installPageFetch } from '../page-fetch/install-page-fetch.js'
import type { ShellServices } from '../shell/shell-services.js'
import { createPageScoreLookup } from './page-score-lookup.js'
import type { PageMarkLookup, PageScoreDeps, PageScoreLookup } from './page-score-lookup.js'
import { netFetchJson } from './score-provider-client.js'

/** Returns the lookup, which the standards publish as `websiteScore`, so a score is asked the same way by trust and by use. */
export function installPageReads (
  ctx: SubsystemContext,
  shell: Pick<ShellServices, 'settings' | 'scoreSources' | 'scoreMarks' | 'scoreProvider'>,
  names: Pick<PageScoreDeps, 'isDevEthName' | 'resolveNameContent' | 'canonicalName'>
): PageScoreLookup & PageMarkLookup {
  // Read lazily by the control channel, which was wired before the settings it reads existed (ADR-0058).
  const websiteScore = createPageScoreLookup({
    sources: shell.scoreSources.list,
    mixOn: () => shell.settings.get('web3.scoreMix'),
    isDevEthName: names.isDevEthName,
    fetchJson: async (url, origin, tunnel) => await netFetchJson(url, origin, undefined, tunnel),
    // An app or a website with a route of its own; a page in a tunnel's profile says so itself (`way`).
    routedCaller: (caller) => ctx.routes?.hub.isRouted(caller) === true,
    resolveNameContent: names.resolveNameContent,
    canonicalName: names.canonicalName,
    manifestAt: async (origin, cid) => await ctx.loader?.manifestAt(origin, cid) ?? { kind: 'unread', reason: 'the loader is not running' },
    marksFor: shell.scoreMarks.lookup
  })
  // `orivon.trust.mark` and the `<orivon-mark>` element read this same lookup, so one origin spends one allowance on both.
  publishWebsiteMark(ctx, async (origin, of, way) => resultOf(await websiteScore.markFor(origin, of, way)))
  publishPageMark(ctx, websiteScore.markFor)
  installPageFetch(ctx, shell.settings, shell.scoreProvider)
  return websiteScore
}
