// The module of a built-in package, drawn in the package page. Orivon's own IPFS and Swarm packages keep their settings in a section of Settings today, and the package page shows that section as it is: the same rows, over the
// same state, asking the same domains. The parts they read are loaded here, as Settings loads them, and an event main pushes reaches the part that takes it.
import { onArmEnded } from '../shared/armed.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { h, replaceChildren } from '../shared/dom.js'
import type { Section } from '../settings/model.js'
import { PinningPart } from '../settings/pinning-part.js'
import { renderRow } from '../settings/rows.js'
import { pinning } from '../settings/sections/pinning.js'
import { swarmStorage } from '../settings/sections/swarm-storage.js'
import type { SettingsPartDef } from '../settings/settings-parts.js'
import { SettingsState } from '../settings/state.js'
import { SwarmOwnNodePart } from '../settings/swarm-own-node-part.js'
import { SwarmStoragePart } from '../settings/swarm-storage-part.js'

/** The sections that are the module of each built-in package that keeps one. */
const MODULES: Readonly<Record<string, readonly Section[]>> = {
  'orivon.ipfs': [pinning],
  'orivon.swarm': [swarmStorage]
}

const PARTS: readonly SettingsPartDef[] = [
  { name: 'pinning', create: (bridge, notify) => new PinningPart(bridge, notify) },
  { name: 'swarmOwnNode', create: (bridge, notify) => new SwarmOwnNodePart(bridge, notify) },
  { name: 'swarmStorage', create: (bridge, notify) => new SwarmStoragePart(bridge, notify) }
]

/** Whether the built-in package `name` has a module to draw here. */
export const hasModule = (name: string): boolean => Object.hasOwn(MODULES, name)

function drawSection (section: Section, state: SettingsState): HTMLElement {
  return h('section', { className: 'section' },
    h('h2', { textContent: section.title }),
    section.intro === undefined ? null : h('p', { className: 'intro', textContent: section.intro }),
    h('div', { className: 'card' }, ...section.rows.filter((row) => row.visible?.(state) !== false).map((row) => renderRow(row, state))))
}

/** Draws the module of the built-in package `name` into `host`; returns what ends it. */
export function mountModule (host: HTMLElement, bridge: OrivonInternal, name: string): () => void {
  const sections = MODULES[name] ?? []
  const state = new SettingsState(bridge, PARTS)
  const draw = (): void => { replaceChildren(host, ...sections.map((section) => drawSection(section, state))) }
  // A change made while the person types, or while a confirm waits for its second press, is drawn once they are done: a redraw would throw it away.
  let pending = false
  const busy = (): boolean => {
    const active = document.activeElement
    if (!host.contains(active)) return false
    if ((active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement) && active.dataset['settled'] !== 'true') return true
    return host.querySelector('.armed:not([data-arm-in-part])') !== null
  }
  const drawUnlessBusy = (): void => {
    if (!pending || busy()) return
    pending = false
    draw()
  }
  const stopChanges = state.onChange(() => { pending = true; drawUnlessBusy() })
  const onFocusOut = (): void => { setTimeout(drawUnlessBusy) }
  document.addEventListener('focusout', onFocusOut)
  const stopArm = onArmEnded(drawUnlessBusy)
  const stopEvents = bridge.onEvent((topic, payload) => {
    for (const part of PARTS) if (state.part(part.name).handle?.(topic, payload) === true) return
  })
  draw()
  void Promise.allSettled(PARTS.map(async (part) => { await state.part(part.name).load?.() })).then(draw)
  return () => {
    stopChanges()
    stopEvents()
    stopArm()
    document.removeEventListener('focusout', onFocusOut)
  }
}
