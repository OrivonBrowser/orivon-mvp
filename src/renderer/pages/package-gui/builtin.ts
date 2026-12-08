// The module of a built-in package, drawn in the package page. Orivon's own IPFS and Swarm packages keep theirs in their own folders (src/packages/<name>/renderer/); the page
// draws their sections as Settings draws any section, with the same rows over the same state, and an event main pushes reaches the part that takes it.
import { onArmEnded } from '../shared/armed.js'
import type { OrivonInternal } from '../shared/bridge.js'
import { h, replaceChildren } from '../shared/dom.js'
import type { PackageCard } from '../integrations/types.js'
import type { Section } from '../settings/model.js'
import { renderRow } from '../settings/rows.js'
import { SettingsState } from '../settings/state.js'
import { BUILTIN_MODULES } from './builtin-modules.js'
import type { PackageGuiModule } from './module.js'

const moduleOf = (name: string): PackageGuiModule | undefined => BUILTIN_MODULES.find((each) => each.name === name)

/** Whether the built-in package `name` has a module to draw here. */
const hasModule = (name: string): boolean => moduleOf(name) !== undefined

/** Whether the package page draws the package's own page beside the module `name`: the module says its package has one. */
export const drawsPageBeside = (name: string): boolean => moduleOf(name)?.page === true

/** The name of the module that draws a package's GUI: the package is a built-in or one the build carries (main says so on the card), it has a GUI, and the build holds a module for its name. */
export const moduleFor = (card: Pick<PackageCard, 'name' | 'builtIn' | 'carried' | 'hasGui'> | undefined): string | undefined =>
  card !== undefined && (card.builtIn || card.carried === true) && card.hasGui && hasModule(card.name) ? card.name : undefined

function drawSection (section: Section, state: SettingsState): HTMLElement {
  return h('section', { className: 'section' },
    h('h2', { textContent: section.title }),
    section.intro === undefined ? null : h('p', { className: 'intro', textContent: section.intro }),
    h('div', { className: 'card' }, ...section.rows.filter((row) => row.visible?.(state) !== false).map((row) => renderRow(row, state))))
}

/** Draws the module of the built-in package `name` into `host`; returns what ends it. */
export function mountModule (host: HTMLElement, bridge: OrivonInternal, name: string): () => void {
  const module = moduleOf(name)
  const sections = module?.sections ?? []
  const parts = module?.parts ?? []
  const state = new SettingsState(bridge, parts)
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
    for (const part of parts) if (state.part(part.name).handle?.(topic, payload) === true) return
  })
  draw()
  void Promise.allSettled(parts.map(async (part) => { await state.part(part.name).load?.() })).then(draw)
  return () => {
    stopChanges()
    stopEvents()
    stopArm()
    document.removeEventListener('focusout', onFocusOut)
  }
}
