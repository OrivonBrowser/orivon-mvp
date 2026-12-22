// The hidden page of the AI models package: the engine and the plan's sign-in, joined to the connections over what the browser hands this page. Its storage keeps the connections and the sealed
// keys, its `fetch` reaches the services, and the person's route is beneath both.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { importCarried } from './carry.js'
import { planRequestBody } from '../plan/plan-request.js'
import { createEngine } from './engine-adapter.js'
import { createPlan } from './plan-adapter.js'
import { startModels } from './start.js'
import type { KeptText } from './storage.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')

const kept: KeptText = {
  get: (name) => localStorage.getItem(name),
  set: (name, value) => { localStorage.setItem(name, value) },
  remove: (name) => { localStorage.removeItem(name) }
}
const reach = async (url: string, init?: RequestInit): Promise<Response> => await fetch(url, init)
const engine = createEngine({ planRequest: planRequestBody, now: Date.now })
const plan = surface.net === undefined ? undefined : createPlan({ net: surface.net, secrets: surface.secrets, kept, fetch: reach, now: Date.now })

// The connections are read once at the start, so what an earlier version kept is taken in first.
void importCarried({ fetch: reach, kept, sleep: async (ms) => { await new Promise((resolve) => setTimeout(resolve, ms)) } })
  .catch((error: unknown) => { console.warn('the earlier model connections could not be taken in', error) })
  .then(() => { startModels({ surface, engine, kept, fetchFor: () => reach, ...(plan === undefined ? {} : { plan }) }) })
