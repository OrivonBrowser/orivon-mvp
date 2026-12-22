// The hidden page of the package: it answers `LLM_0_1` with the person's Claude Code, serves the package's page and states the facts of a bug report.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import { serveChannel } from './channel.js'
import { MODEL_CODE } from './declaration.js'
import { SWEEP_MS } from './limits.js'
import { createClaudeProvider } from './provider.js'
import { factsOf } from './report.js'
import { createSettings } from './settings.js'

const surface = (window as unknown as { orivonIntegration?: OrivonIntegrationHost }).orivonIntegration
if (surface === undefined) throw new Error('this page is run by the browser as an integration')
const native = surface.native
if (native === undefined) throw new Error('the browser gives this page no way to run a program')

const settings = createSettings(window.localStorage)
let push: (() => void) | undefined
const provider = createClaudeProvider({ native, settings, host: surface, now: Date.now, changed: () => { push?.(); surface.report(factsOf(provider, settings)) } })
push = serveChannel(provider, settings)
surface.provide(MODEL_CODE, provider.implementation)
surface.report(factsOf(provider, settings))
setInterval(() => { void provider.manager.sweep().catch(() => undefined) }, SWEEP_MS)
