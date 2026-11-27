// What orivon://report is told when a page served from this computer (a loopback address, or a developer `.eth` name that points at it)
// asked to use Orivon permissions and its manifest was refused (./grant-without-install.ts). The page stays as it was, and the
// refusal is otherwise a console line.
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { LocalGrantOutcome, LocalManifestRefusal } from './grant-without-install.js'

/** The words a note carries for each reason: no address and no path in them, since a summary travels in a report. */
export const LOCAL_MANIFEST_REFUSALS: Readonly<Record<LocalManifestRefusal, string>> = {
  'fetch-failed': 'A local page asked to use Orivon permissions, but its manifest could not be fetched, so the page stays as it was.',
  'http-status': 'A local page asked to use Orivon permissions, but its server did not answer the manifest request with a file, so the page stays as it was.',
  'too-large': 'A local page asked to use Orivon permissions, but its manifest is larger than Orivon reads, so the page stays as it was.',
  'not-json': 'A local page asked to use Orivon permissions, but its manifest is not valid JSON, so the page stays as it was.',
  'invalid-manifest': 'A local page asked to use Orivon permissions, but its manifest is not one Orivon accepts, so the page stays as it was.',
  'widens-held-grants': 'A local page\'s manifest now asks for more than this session granted it, so nothing changed until Orivon restarts.'
}

/** Notes a refusal for the report, with the origin and the reason in the log line only; a grant that went through is not noted. */
export function noteLocalManifestRefusal (origin: string, outcome: LocalGrantOutcome): void {
  if (outcome.outcome !== 'rejected') return
  noteProblem({ area: 'app-install', summary: LOCAL_MANIFEST_REFUSALS[outcome.kind], code: `local-manifest:${outcome.kind}`, detail: `${origin} ${outcome.reason}` })
}
