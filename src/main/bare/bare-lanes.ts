// The one file that names the modules the runtime, the allow-list and the consent are built in, and turns each into the
// narrow shape `bare-subsystem.ts` uses.
import { join } from 'node:path'
import { LIMITS } from '../../contracts/index.js'
import { createBareWorkerConsent, installBareWorkerConsent } from '../consent/bare-worker-consent.js'
import { BareWorkerOff } from '../consent/bare-worker-off.js'
import { sharedPageTracker } from '../children/children-subsystem.js'
import type { SubsystemContext } from '../registry.js'
import { createProfileAllowList } from './allow-list-runner.js'
import { createBareSubsystem } from './bare-subsystem.js'
import type { BareLaneParts } from './bare-subsystem.js'
import { bareRuntimeStatus, resolveBareRuntime } from './runtime-binary.js'

/** The file the person's "off" for a listed publisher's program is kept in; a private session keeps none, and has every one off until it is turned on there. */
const OFF_FILE = 'bare-worker-off.json'

function laneParts (ctx: SubsystemContext): BareLaneParts {
  const broker = ctx.broker
  if (broker === undefined) throw new Error('the Bare worker consent needs the broker: list the Bare worker subsystem after it')
  const pages = sharedPageTracker()
  if (pages === undefined) throw new Error('the Bare worker consent needs the page tracker: list the Bare worker subsystem after childrenSubsystem')
  const userDataPath = ctx.app.getPath('userData')
  const allowList = createProfileAllowList({ profileDir: userDataPath })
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
    limits: LIMITS
  }
}

export const bareSubsystem = createBareSubsystem(laneParts)
