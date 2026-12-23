// The one file that names the modules the runtime, the allow-list and the consent are built in, and turns each into the
// narrow shape `bare-subsystem.ts` uses.
import { join } from 'node:path'
import { LIMITS } from '../../contracts/index.js'
import { createBareWorkerConsent, installBareWorkerConsent } from '../consent/bare-worker-consent.js'
import { BareWorkerOff } from '../consent/bare-worker-off.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { ADDRESSES } from '../../protocols/address.js'
import { sharedPageTracker } from '../children/children-subsystem.js'
import { ownRowsOf } from '../integrations/listed-origins.js'
import type { SubsystemContext } from '../registry.js'
import { servingIntegrationOf } from '../verifier/claimed-page.js'
import { documentServedBy } from '../verifier/document-loads-store.js'
import { createProfileAllowList } from './allow-list-runner.js'
import { createBareSubsystem } from './bare-subsystem.js'
import type { BareLaneParts } from './bare-subsystem.js'
import { ownReaderOf, readerRefusal } from './reader-gate.js'
import type { ReaderGateFacts } from './reader-gate.js'
import { bareRuntimeStatus, resolveBareRuntime } from './runtime-binary.js'

/** The file the person's "off" for a listed publisher's program is kept in; a private session keeps none, and has every one off until it is turned on there. */
const OFF_FILE = 'bare-worker-off.json'

/** The web contents of the tab a call came from, which the caller hands over opaque. */
function tabOf (caller: DialogCaller | undefined): number | undefined {
  const contents = caller?.contents?.() as { readonly id?: unknown } | undefined
  return typeof contents?.id === 'number' ? contents.id : undefined
}

/** What says who read a listed app's files. The registry and the list of the browser's own packages are read at each question: neither is there early in a start, and then no row is the browser's own. */
function readerFacts (ctx: SubsystemContext, userDataPath: string): ReaderGateFacts {
  const storage = nodeLoaderStorage(userDataPath)
  return {
    entries: () => ctx.integrations?.entries() ?? [],
    revocationOf: (entry) => ctx.integrations?.revocationOf(entry),
    isOwn: (entry) => ownRowsOf(ctx.integrationInstall?.packageNames)(entry),
    servingNow: (origin) => servingIntegrationOf(`${origin}/`)?.row,
    readPin: async (origin) => await storage.readPin(origin),
    servedLiveBy: (origin, caller) => {
      const tab = tabOf(caller)
      return tab === undefined ? undefined : documentServedBy(tab, origin)?.row
    }
  }
}

function laneParts (ctx: SubsystemContext): BareLaneParts {
  const broker = ctx.broker
  if (broker === undefined) throw new Error('the Bare worker consent needs the broker: list the Bare worker subsystem after it')
  const pages = sharedPageTracker()
  if (pages === undefined) throw new Error('the Bare worker consent needs the page tracker: list the Bare worker subsystem after childrenSubsystem')
  const userDataPath = ctx.app.getPath('userData')
  const facts = readerFacts(ctx, userDataPath)
  const allowList = createProfileAllowList({
    profileDir: userDataPath,
    ownReader: { of: (origin) => ownReaderOf(facts, origin), onChange: (listener) => ADDRESSES.onClaimsChanged(listener) }
  })
  // One consent decides the kind for the host and shows its row in the site's permissions (`../permissions/bare-worker-row.ts`).
  const consent = createBareWorkerConsent({ allowList, off: new BareWorkerOff(ctx.privateSession ? null : join(userDataPath, OFF_FILE)), broker, pages })
  installBareWorkerConsent(consent)
  return {
    allowList,
    consent: {
      granted: consent.bareWorkerGranted,
      ask: consent.askBareWorker,
      onRevoked: consent.onBareWorkerRevoked,
      status: () => consent.status(),
      dispose: () => {
        installBareWorkerConsent(undefined)
        consent.dispose()
      }
    },
    runtime: {
      resolve: resolveBareRuntime,
      status: async () => {
        const { state, version, detail } = await bareRuntimeStatus()
        return { state, version, detail: detail ?? '' }
      }
    },
    limits: LIMITS,
    readerRefusal: async (origin, caller) => await readerRefusal(facts, origin, caller)
  }
}

export const bareSubsystem = createBareSubsystem(laneParts)
