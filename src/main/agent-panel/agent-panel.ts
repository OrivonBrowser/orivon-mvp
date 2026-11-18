// The AI agent's panel: the agent in use is an entry of the side panel's picker in every window, shown as a page of the agent in
// the session of its host, under the browser's frame (its name, its site, the mode it is in, Stop). What the entry shows, and when, is decided here;
// ./agent-page.ts says which agent, ./agent-notices.ts what the entry says when it has no page and ./mode-choice.ts what a choice of mode does. Tied to Electron.
import { join } from 'node:path'
import { session as electronSession } from 'electron'
import type { Principal } from '../../broker/policy/principal.js'
import { agentInUse } from '../../integrations/registry-model.js'
import { acceptAuto, autoAccepted, modeOf, onModeChange, setMode } from '../agent-floor/seat.js'
import { hostPartition } from '../integration-host/host-partition.js'
import type { AcquireResult } from '../integration-host/host-pool.js'
import type { TunnelOf } from '../integration-host/host-session.js'
import { holdPanelOpen } from '../integration-host/panel-open.js'
import { createPanelView } from '../integration-host/panel-view.js'
import type { PanelClosedReason, PanelView } from '../integration-host/panel-view.js'
import { startRefusalWords } from '../integration-host/runner-status.js'
import { agentsOn, onAgentSwitch } from '../integrations/agent-switch.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { onGuestChosen, panelOf, setGuestEntries } from '../side-panel/side-panel-host.js'
import type { GuestFrame } from '../side-panel/side-panel-host.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { AGENT_PANEL_URL_ARGUMENT } from '../channels.js'
import { AGENT_ENTRY, AGENT_TITLE } from './agent-entry.js'
import { noticeOf } from './agent-notices.js'
import type { NoticeCause, NoticeGoes } from './agent-notices.js'
import { agentStateOf, chosenPrincipal } from './agent-page.js'
import type { AgentWork, LastEnd } from './agent-work.js'
import { autoQuestionSpec, TURN_ON } from './auto-question.js'
import type { FolderExporter } from './folder-exporter.js'
import { createModeChoice, modesFrame } from './mode-choice.js'

/** The publisher name the picker keeps this entry under, apart from the extensions'. */
const ENTRY_SOURCE = 'ai-agent'

export interface AgentPanelDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants' | 'privateSession' | 'onChange'>
  readonly windows: () => readonly ShellWindow[]
  /** Starts the agent's host, or finds it live. */
  readonly start: (principal: Principal) => Promise<AcquireResult>
  readonly tunnelOf: TunnelOf
  readonly work: AgentWork
  /** The agent that comes with the browser is granted nothing until the person says: `ensureGrants` asks, in `window`, what it may use if they have not answered. */
  readonly builtIn?: { readonly ensureGrants: (window: ShellWindow) => Promise<unknown> }
  /** Lets the built-in agent's panel save its workspace as a folder. An installed agent's panel is given nothing of the kind. */
  readonly folders?: FolderExporter
}

/** One window's panel of the agent. */
interface Shown {
  readonly principal: Principal
  /** The agent's name and site as the frame draws them. */
  readonly who: { readonly name: string, readonly site: string }
  readonly release: () => void
  panel?: PanelView
}

/** What the bug report states of the agent: never what it was asked or answered. */
export interface AgentFacts {
  readonly switchOn: boolean
  /** The declaration id of the agent in use, or null. */
  readonly inUse: string | null
  /** The agent in use is the one that comes with the browser or one the person installed; absent while none is in use. */
  readonly type?: 'built-in' | 'installed'
  readonly panelOpen: boolean
  readonly lastEnd: LastEnd | null
}

export interface AgentPanel {
  readonly reading: () => AgentFacts
  /** The data the agent keeps was deleted and its panels closed: each window on the entry says so, and a panel on its way is not shown. */
  readonly dataDeleted: () => void
}

/** Work no one waits for: a failure is logged, never lost to an unhandled rejection. */
function background (work: Promise<void>): void {
  work.catch((error: unknown) => { console.error('[orivon][ai-agent] the panel failed:', error) })
}

export function createAgentPanel (deps: AgentPanelDeps): AgentPanel {
  const { integrations, work } = deps
  const shown = new Map<ShellWindow, Shown>()
  /** The windows whose panel is on its way, so a registry change in the meantime does not start a second. */
  const opening = new Set<ShellWindow>()
  const turns = new WeakMap<ShellWindow, number>()
  /** Bumped when the agent's work is ended, so a panel that was on its way when it happened is not shown. */
  let epoch = 0

  const state = (): ReturnType<typeof agentStateOf> => agentStateOf(integrations, agentsOn())
  const choice = createModeChoice({ modeOf, setMode, autoAccepted, acceptAuto })
  /** The frame of a panel of the agent: who it is, and the mode it is in now. */
  const frameOf = (entry: Shown): GuestFrame => ({ ...entry.who, modes: modesFrame(modeOf(entry.principal)) })
  const showsEntry = (window: ShellWindow): boolean => panelOf(window)?.view() === AGENT_ENTRY

  function follow (window: ShellWindow, goes: NoticeGoes): void {
    if (goes === 'integrations') window.tabs.openInternal('settings', '/integrations/type/ai-agent')
    else if (goes === 'settings') window.tabs.openInternal('settings', '/integrations/type/ai-agent#ai-agent')
    else background(open(window))
  }

  /** The entry shows words in place of the agent's page. */
  function words (window: ShellWindow, cause?: NoticeCause): void {
    const notice = noticeOf(state(), cause)
    panelOf(window)?.setGuest({
      id: AGENT_ENTRY,
      title: AGENT_TITLE,
      notice: { text: notice.text, ...(notice.link === undefined ? {} : { link: notice.link.label }) },
      ...(notice.link === undefined ? {} : { link: () => { follow(window, notice.link?.goes ?? 'start') } })
    })
  }

  /** Auto's first question for an agent, over the window the choice was made in: true only for the person's press on Turn on Auto. Never asked where there is no tab to hang it from. */
  async function askAuto (window: ShellWindow, agent: string): Promise<boolean> {
    const tabId = window.window.isDestroyed() ? undefined : window.tabs.getState().activeTabId
    if (tabId === undefined || tabId === null) return false
    const result = await askQuestion({ window, tabId }, autoQuestionSpec(agent))
    return result.clicked === true && result.response === TURN_ON
  }

  function closePanelOf (window: ShellWindow, entry: Shown | undefined = shown.get(window)): void {
    if (entry === undefined) return
    if (shown.get(window) === entry) shown.delete(window)
    entry.release()
    entry.panel?.close()
  }

  function ended (window: ShellWindow, entry: Shown, reason: PanelClosedReason): void {
    if (shown.get(window) === entry) shown.delete(window)
    entry.release()
    if (reason === 'gone' && showsEntry(window)) words(window, 'gone')
  }

  /** Shows the entry in `window`: the agent's page when one can be opened, else the words that say why not. */
  async function open (window: ShellWindow): Promise<void> {
    const host = panelOf(window)
    if (host === undefined) return
    const mine = (turns.get(window) ?? 0) + 1
    const born = epoch
    turns.set(window, mine)
    closePanelOf(window)
    const current = state()
    if (current.kind !== 'ready') { words(window); return }
    const { page } = current
    const stale = (): boolean => turns.get(window) !== mine || born !== epoch || !showsEntry(window)
    opening.add(window)
    try {
      words(window, 'starting')
      if (page.builtIn) {
        await deps.builtIn?.ensureGrants(window)
        if (stale()) return
      }
      const started = await deps.start(page.principal)
      if (stale()) return
      if (!started.ok) { words(window, { refused: startRefusalWords(started.reason) }); return }
      const partition = hostPartition(page.origin, page.declarationId)
      if (partition === null) { words(window, { refused: 'Its panel cannot be opened.' }); return }
      const entry: Shown = { principal: page.principal, who: { name: page.name, site: page.site }, release: holdPanelOpen(page.principal) }
      let panel: PanelView
      try {
        panel = await createPanelView({
          // The host's own session: the page and the agent share storage and a BroadcastChannel, and the panel has the host's seal.
          session: electronSession.fromPartition(partition, { cache: false }),
          tunnelOf: deps.tunnelOf,
          url: page.url,
          parent: window.window,
          stackedByOwner: true,
          // The side panel places the page below its frame; nothing here puts it in the window.
          placement: () => null,
          ...(page.builtIn && deps.folders !== undefined
            ? {
                preload: {
                  path: join(import.meta.dirname, '../preload/agent-panel.js'),
                  arguments: [`${AGENT_PANEL_URL_ARGUMENT}${page.url}`],
                  beforeLoad: (contents: Electron.WebContents) => { deps.folders?.attach(contents, page.url, window) }
                }
              }
            : {}),
          onClosed: (reason) => { ended(window, entry, reason) }
        })
      } catch (error) {
        entry.release()
        console.error('[orivon][ai-agent] the panel did not open:', error)
        if (!stale()) words(window, { refused: 'Its panel did not open.' })
        return
      }
      entry.panel = panel
      if (stale()) { entry.release(); panel.close(); return }
      shown.set(window, entry)
      panelOf(window)?.setGuest({
        id: AGENT_ENTRY,
        title: AGENT_TITLE,
        view: panel.view,
        frame: frameOf(entry),
        pickMode: (mode) => { background(choice.choose(entry.principal, mode, async () => await askAuto(window, entry.who.name)).then(() => {})) },
        stop: () => { background(stop()) },
        closed: () => { closePanelOf(window, entry) }
      })
    } finally {
      opening.delete(window)
    }
  }

  const windowsShowing = (): ShellWindow[] => deps.windows().filter(showsEntry)

  /** The person pressed Stop: what the agent is doing ends, in every window, and the entry says so. */
  async function stop (): Promise<void> {
    const principal = chosenPrincipal(integrations.entries())
    if (principal === undefined) return
    epoch += 1
    const done = work.end(principal, 'stop')
    for (const window of windowsShowing()) words(window, 'stopped')
    await done
  }

  async function switched (on: boolean): Promise<void> {
    if (on) {
      for (const window of windowsShowing()) if (!shown.has(window) && !opening.has(window)) background(open(window))
      return
    }
    epoch += 1
    const principal = chosenPrincipal(integrations.entries())
    const done = principal === undefined ? undefined : work.end(principal, 'switch-off')
    for (const window of windowsShowing()) words(window)
    await done
  }

  /** The rows changed: an agent added, replaced or removed. A window on the entry follows the agent now in use. */
  function reconcile (): void {
    const current = state()
    for (const window of windowsShowing()) {
      const have = shown.get(window)
      if (have !== undefined && current.kind === 'ready' && current.page.principal === have.principal) continue
      if (opening.has(window)) continue
      background(open(window))
    }
  }

  integrations.onChange(reconcile)
  // A mode changed anywhere (the picker in another window, the press on a Plan card): every window on this agent's panel shows the mode now.
  onModeChange(({ principal }) => {
    for (const [window, entry] of shown) if (entry.principal === principal && showsEntry(window)) panelOf(window)?.updateFrame(AGENT_ENTRY, frameOf(entry))
  })
  // First, so the agent's calls are answered before the host pool puts its host to sleep.
  onAgentSwitch((on) => { background(switched(on)) }, 'first')
  onGuestChosen((window, id) => { if (id === AGENT_ENTRY) background(open(window)) })
  // Listed in every window, an agent set up or not: with none, the entry says how to set one up.
  setGuestEntries([{ id: AGENT_ENTRY, title: AGENT_TITLE }], ENTRY_SOURCE)

  return {
    reading: () => {
      const inUse = agentInUse(integrations.entries(), agentsOn())
      return { switchOn: agentsOn(), inUse: inUse?.declaration?.id ?? null, ...(inUse === undefined ? {} : { type: inUse.builtIn ? 'built-in' as const : 'installed' as const }), panelOpen: shown.size > 0, lastEnd: work.last() }
    },
    dataDeleted: () => {
      epoch += 1
      for (const window of windowsShowing()) words(window, 'cleared')
    }
  }
}
