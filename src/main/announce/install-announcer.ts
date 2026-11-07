// Builds the announcer the process runs, over the verifier requests, the check before publishing and the question panel, and hands the report the
// reader of what it did. The one file here that imports `electron`, through the sheet's tab (`../publish-scan/ask-in-tab.ts`).

import { setPublishingReader } from '../diagnostics/publishing-hook.js'
import { exposeAnnouncerForTests } from '../dev/dev-announcer.js'
import type { PreviewOpener } from '../preview/preview-ports.js'
import { askInTab } from '../publish-scan/ask-in-tab.js'
import { checkBeforePublish } from '../publish-scan/check-before-publish.js'
import type { BuiltinVerifier } from '../standards/builtin-providers/environment.js'
import { createAnnouncer } from './announcer.js'
import type { Announcer } from './announcer.js'
import { AnnounceStats } from './stats.js'

export interface AnnouncerInputs {
  readonly verifier: Pick<BuiltinVerifier, 'verifierIpfsPins' | 'verifierIpfsPublish'>
  /** Opens the sealed preview a sheet's link names; without it the sheet has no link. */
  readonly previews?: PreviewOpener | undefined
  /** Whether the person has set a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** Whether the person keeps published sites announced; on when absent. */
  readonly announcing?: () => boolean
  /** How many times a partition of a caller has been retired, as a Delete of the site does: a yes given before that is not one any more. */
  readonly retirementsOf?: (caller: string) => number
  readonly log?: (line: string) => void
}

/** Builds the process's announcer, in place of any built before. The check before publishing must be installed first. */
export function installAnnouncer ({ verifier, previews, relaySet, announcing, retirementsOf, log = (line) => { console.log(line) } }: AnnouncerInputs): Announcer {
  const stats = new AnnounceStats(log, relaySet)
  const announcer = createAnnouncer({ verifier, check: checkBeforePublish, ask: askInTab, previews, relaySet, ...(announcing !== undefined && { announcing }), ...(retirementsOf !== undefined && { retirementsOf }), stats })
  setPublishingReader(() => stats.reading())
  exposeAnnouncerForTests(announcer, stats)
  return announcer
}
