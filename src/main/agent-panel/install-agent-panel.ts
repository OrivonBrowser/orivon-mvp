// Registered in `../shell/shell-installers.ts`: seats the Settings switch for AI agents once the settings exist, and starts the
// agent's panel over the registry, the host pool and the standards' router. Without them there is nothing to start.
import { join } from 'node:path'
import { app } from 'electron'
import { agentFloors, agentReads, modeOf, seatAgentModes } from '../agent-floor/seat.js'
import { setAgentReader, setAgentRefresh, setAgentTaskReader } from '../diagnostics/agent-hook.js'
import { agentModelCallsOf } from '../diagnostics/model-hook.js'
import { closePanelsOf } from '../integration-host/panel-view.js'
import { agentSwitchChanged, seatAgentSwitch } from '../integrations/agent-switch.js'
import { holdsPrincipal } from '../integrations/held-principal.js'
import type { ShellInstaller } from '../shell/shell-installers.js'
import { embeddedBundle } from '../builtin-agent/embedded.js'
import { createBuiltInFacts } from '../builtin-agent/facts.js'
import { readLastTask, readUsageCookie } from '../builtin-agent/facts-seam.js'
import { registerAgentClear, seatDataDeleted } from '../builtin-agent/delete-data.js'
import { builtInGrants } from '../builtin-agent/grant-seam.js'
import { createAgentPanel } from './agent-panel.js'
import { agentModeReadings, startAgentModes } from './agent-modes.js'
import { createAgentWork } from './agent-work.js'
import { createFolderExporter } from './folder-exporter.js'

export const installAgentPanel: ShellInstaller = {
  name: 'agent-panel',
  install: (_app, services, ctx) => {
    const { settings } = services
    seatAgentSwitch({ get: () => settings.get('ai.agent'), set: (on) => { settings.set('ai.agent', on) } })
    settings.onChange(({ key }) => { if (key === 'ai.agent') agentSwitchChanged() })
    // Hosts and rows were settled while the switch read off: settle them again with what the person left it at.
    agentSwitchChanged()
    const { integrations, integrationHost, standards, routes } = ctx
    if (integrations === undefined || integrationHost === undefined || standards === undefined || routes === undefined) return
    // The person's mode for each agent: the floors read it at every call, and a private window keeps it in memory only.
    seatAgentModes(startAgentModes({ path: join(app.getPath('userData'), 'agent-modes.json'), privateSession: ctx.privateSession, integrations }))
    const work = createAgentWork({
      // The run is over, so what the agent was shown is forgotten; the questions open for it close first and the calls waiting on them are refused, then the calls in flight are ended.
      cancelCalls: (principal) => {
        agentReads()?.end(principal)
        return (agentFloors()?.gate.end(principal) ?? 0) + standards.router.cancelCallsOf(principal)
      },
      closePanels: closePanelsOf,
      sleepHost: async (principal) => { await integrationHost.sleep(principal) },
      now: Date.now,
      log: (message) => { console.warn(message) }
    })
    // Ahead of the handler that holds the quit while the stores flush, which starts shutting the hosts down: the agent's calls are
    // answered `closed` before the model's host can fail them, so its tasks end as stopped and not as faults.
    app.prependListener('before-quit', () => {
      try {
        work.quit(integrations.entries().flatMap((row) => row.type === 'ai-agent' && row.principal !== undefined ? [row.principal] : []))
      } catch (error) {
        // A throw out of a quit listener is an uncaught exception: a blocking error dialog over a browser that is leaving.
        console.error('[ai-agent] answering the agent\'s calls at quit failed:', error)
      }
    })
    const folders = createFolderExporter()
    const panel = createAgentPanel({
      integrations,
      windows: () => services.windows.all().filter((entry) => !entry.window.isDestroyed()),
      start: async (principal) => await integrationHost.start(principal),
      tunnelOf: (target) => routes.controller.tunnelOf(target),
      work,
      folders,
      ...(ctx.broker === undefined ? {} : { builtIn: builtInGrants({ integrations, use: ctx.broker.use, standards }) })
    })
    const builtIn = createBuiltInFacts({ bundle: embeddedBundle, usageCookie: async () => await readUsageCookie(app.getPath('userData')), exports: folders.counts })
    setAgentRefresh(builtIn.refresh)
    setAgentTaskReader(async () => await readLastTask(app.getPath('userData')))
    seatDataDeleted(panel.dataDeleted)
    registerAgentClear(ctx)
    setAgentReader(() => {
      const facts = panel.reading()
      const { lastEnd } = facts
      const floors = agentFloors()?.counts.reading()
      const reads = agentReads()?.counts()
      const asks = floors === undefined ? undefined : { ...floors, ...(reads === undefined ? {} : { read: reads }) }
      const agents = new Set(integrations.entries().flatMap((row) => row.type === 'ai-agent' && row.principal !== undefined ? [row.principal as string] : []))
      return { ...facts, lastEnd: lastEnd === null ? null : { by: lastEnd.by, calls: lastEnd.calls, secondsAgo: Math.max(0, Math.round((Date.now() - lastEnd.at) / 1000)) }, modelCalls: agentModelCallsOf(agents), builtIn: builtIn.reading(), modes: agentModeReadings(integrations, modeOf), ...(asks === undefined ? {} : { asks }) }
    })
  }
}
