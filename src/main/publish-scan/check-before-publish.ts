// The one place the rest of the browser reaches the check before publishing: `checkBeforePublish(caller, cid)`, and `checkPublishedSource(caller, published)` for content the integration
// that answers a call reads out. The gate itself is built in
// ./gate.ts over what it is given; this file builds the one the process runs, from the verifier requests and the question panel, and keeps
// it for the callers that come later. Calling it before the gate is installed throws, since a publish that skipped the check would be a bug.

import { exposePublishGateForTests } from '../dev/dev-publish-gate.js'
import { setPublishScanReader } from '../diagnostics/publish-scan-hook.js'
import { askInTab } from './ask-in-tab.js'
import { createPublishGate } from './gate.js'
import type { GateContext, PublishedSource, PublishGate, PublishGateDeps, PublishVerdict } from './gate.js'

export type { GateContext, PublishedSource, PublishVerdict } from './gate.js'
export type { Finding, FindingKind } from './types.js'

let installed: PublishGate | undefined

/** Builds the process's gate over `verifier`, in place of any built before. */
export function installPublishGate (verifier: PublishGateDeps['verifier'], keeps: PublishGateDeps['keeps'], retirementsOf?: PublishGateDeps['retirementsOf'], answeredByMode?: PublishGateDeps['answeredByMode']): PublishGate {
  const gate = createPublishGate({ verifier, keeps, ask: askInTab, ...(retirementsOf !== undefined && { retirementsOf }), ...(answeredByMode !== undefined && { answeredByMode }) })
  installed = gate
  setPublishScanReader(() => gate.stats.reading())
  exposePublishGateForTests(gate)
  return gate
}

/** Forgets every answer the check's sheet was given, as clearing cached data does: they were for files the node no longer has. */
export function forgetScanAnswers (): void {
  installed?.answers.clear()
}

/** Scans the content `cid` that `caller` keeps and says whether the announce may go ahead, asking the person when something found blocks. */
export async function checkBeforePublish (caller: string, cid: string, context?: GateContext): Promise<PublishVerdict> {
  if (installed === undefined) throw new Error('the check before publishing has not been installed')
  return await installed.checkBeforePublish(caller, cid, context)
}

/** Scans what `published.source` reads, as `caller` published it, and says whether the call may go ahead, asking the person when something found blocks. */
export async function checkPublishedSource (caller: string, published: PublishedSource, context?: GateContext): Promise<PublishVerdict> {
  if (installed === undefined) throw new Error('the check before publishing has not been installed')
  return await installed.checkSource(caller, published, context)
}
