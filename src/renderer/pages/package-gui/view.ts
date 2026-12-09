// The package page's surface: a thin header that always names the package and where it comes from, and a body for the one state the package is in: its module (a package the build carries; the one with a page of
// its own has that page above its module), its own page (an installed package with a GUI), a line that it has none, or the catalogue's cards when it is not installed. The package's own page is not drawn here: main lays it over the body's place, which this reports.
import type { OrivonInternal } from '../shared/bridge.js'
import { h, replaceChildren } from '../shared/dom.js'
import { badgeCheckIcon } from '../shared/integration-icons.js'
import { serviceIcon } from '../shared/service-icon.js'
import { letterTile } from '../shared/letter-tile.js'
import { isUnpackedCard, markOf, originWords } from '../integrations/package-model.js'
import type { PackageCandidate, PackageCard } from '../integrations/types.js'
import { drawsPageBeside, moduleFor, mountModule } from './builtin.js'
import type { PackageGuiState } from './state.js'

const VERIFIED_WORDS = 'Verified: the name is this site\'s own.'

const levelWords = (level: PackageCandidate['level']): string | undefined => level === undefined ? undefined : level === null ? 'Web3 Score: not rated' : `Web3 Score: level ${String(level)}`

export class PackageGuiView {
  private readonly head = h('header', { className: 'gui-head' })
  private readonly body = h('main', { className: 'gui-body' })
  /** Where the package's own page is drawn: kept across redraws, so main hears of a move and not of a rebuild. */
  private readonly slot = h('div', { className: 'gui-slot', id: 'gui-slot' })
  private stopModule: (() => void) | undefined
  private drawnModule: string | undefined
  private watching: ResizeObserver | undefined

  constructor (private readonly state: PackageGuiState, private readonly bridge: OrivonInternal) {}

  mount (root: HTMLElement): void {
    root.append(h('div', { className: 'gui-page' }, this.head, this.body))
    this.state.onChange(() => { this.render() })
    window.addEventListener('resize', () => { this.report() })
    this.render()
  }

  private render (): void {
    const { phase } = this.state
    const card = phase.kind === 'installed' ? phase.card : undefined
    document.title = card === undefined ? this.state.name : `${card.title} · ${this.state.name}`
    replaceChildren(this.head, this.header(card, phase.kind === 'installed' ? phase.icons : {}))
    const wantsModule = moduleFor(card)
    if (wantsModule === undefined) this.unmountModule()
    if (wantsModule !== undefined) {
      if (this.drawnModule !== wantsModule) this.showModule(wantsModule)
      // Why the package's own page is not drawn, under the module that has one.
      if (drawsPageBeside(wantsModule)) this.slot.textContent = this.state.notDrawn ?? ''
      return
    }
    this.body.className = 'gui-body'
    if (phase.kind === 'loading') replaceChildren(this.body)
    else if (phase.kind === 'unavailable') replaceChildren(this.body, this.message('The browser cannot read its packages right now.'))
    else if (card === undefined) replaceChildren(this.body, this.missing(phase.kind === 'missing' ? phase.candidates : []))
    else if (card.hasGui && !card.builtIn) this.showSlot()
    else replaceChildren(this.body, this.noGui())
  }

  private header (card: PackageCard | undefined, icons: Readonly<Record<string, string>>): HTMLElement {
    const { name } = this.state
    const mark = card === undefined ? letterTile(name, 'gui-mark') : serviceIcon(card.mark, card.title, 'gui-mark', 'span', card.picture ?? markOf(card, icons).src)
    const origin = card === undefined
      ? h('span', { className: 'gui-origin', textContent: this.state.phase.kind === 'loading' ? '' : 'Not installed' })
      : card.builtIn || isUnpackedCard(card)
        ? h('span', { className: 'gui-origin', textContent: originWords(card) })
        : h('span', { className: 'gui-origin', title: card.origin ?? '' }, 'From ', h('strong', { textContent: card.site ?? card.origin ?? '' }))
    const verified = card?.verified === true
      ? h('span', { className: 'gui-verified', title: VERIFIED_WORDS }, badgeCheckIcon(), 'Verified')
      : null
    return h('div', { className: 'gui-head-row' },
      mark,
      h('div', { className: 'gui-id' },
        h('h1', { className: 'gui-title', textContent: card?.title ?? (name === '' ? 'Package' : name) }),
        h('div', { className: 'gui-meta' }, h('code', { className: 'gui-name', textContent: name }), origin, verified)),
      h('nav', { className: 'gui-links' },
        card === undefined ? null : h('button', { className: 'btn', type: 'button', textContent: 'Info', onclick: () => { void this.state.open('settings', `/integrations/package/${encodeURIComponent(card.name)}`) } }),
        h('button', { className: 'btn', type: 'button', textContent: 'Integrations', onclick: () => { void this.state.open('settings', '/integrations') } })))
  }

  private message (words: string): HTMLElement {
    return h('p', { className: 'gui-message', textContent: words })
  }

  private noGui (): HTMLElement {
    return h('div', { className: 'gui-state' },
      h('p', { className: 'gui-message', textContent: 'This package has no GUI' }),
      h('button', { className: 'btn primary', type: 'button', textContent: 'Go back to Integrations', onclick: () => { void this.state.open('settings', '/integrations') } }))
  }

  private missing (candidates: readonly PackageCandidate[]): HTMLElement {
    const note = this.state.note === undefined ? null : h('p', { className: 'gui-note', textContent: this.state.note })
    if (candidates.length === 0) return h('div', { className: 'gui-state' }, note, this.message('No package of this name is installed or listed in your catalogues.'))
    return h('div', { className: 'gui-state' }, note,
      this.message('This package exists but is not installed yet on your browser'),
      h('div', { className: 'gui-cards' }, ...candidates.map((candidate) => this.cardOf(candidate))))
  }

  private cardOf (candidate: PackageCandidate): HTMLElement {
    const { state } = this
    const problem = state.problem?.address === candidate.address ? state.problem.words : ''
    const score = levelWords(candidate.level)
    return h('div', { className: 'gui-card' },
      letterTile(candidate.name, 'gui-card-mark'),
      h('div', { className: 'gui-card-text' },
        h('div', { className: 'gui-card-title', textContent: candidate.name }),
        candidate.summary === '' ? null : h('div', { className: 'gui-card-summary', textContent: candidate.summary }),
        h('div', { className: 'gui-card-from' }, `From ${candidate.catalogue} · `, h('code', { textContent: candidate.address }), score === undefined ? null : ` · ${score}`),
        problem === '' ? null : h('div', { className: 'problem', role: 'alert', textContent: problem })),
      candidate.installable
        ? h('button', { className: 'btn primary', type: 'button', textContent: state.installing === candidate.address ? 'Installing...' : 'Install', disabled: state.installing !== undefined, onclick: () => { void state.install(candidate) } })
        : h('span', { className: 'gui-card-cannot', textContent: 'Cannot be added from here' }))
  }

  private showModule (name: string): void {
    this.unmountModule()
    const beside = drawsPageBeside(name)
    this.body.className = beside ? 'gui-body gui-module gui-split' : 'gui-body gui-module'
    const host = h('div', { className: 'gui-module-host' })
    // A module whose package has a page of its own as well: the page's place above, the module's sections scrolling under it.
    if (beside) {
      this.slot.textContent = this.state.notDrawn ?? ''
      replaceChildren(this.body, this.slot, host)
      this.watchSlot()
    } else replaceChildren(this.body, host)
    this.drawnModule = name
    this.stopModule = mountModule(host, this.bridge, name)
  }

  private unmountModule (): void {
    this.stopModule?.()
    this.stopModule = undefined
    this.drawnModule = undefined
  }

  /** The body is the place the package's own page is drawn; its words (why it is not drawn) are in it, under the page. */
  private showSlot (): void {
    this.body.className = 'gui-body gui-drawn'
    this.slot.textContent = this.state.notDrawn ?? ''
    if (this.body.firstChild !== this.slot) replaceChildren(this.body, this.slot)
    this.watchSlot()
  }

  /** Reports the slot's place now and whenever it moves; the slot is kept across redraws, so it is watched once. */
  private watchSlot (): void {
    if (this.watching === undefined) {
      this.watching = new ResizeObserver(() => { this.report() })
      this.watching.observe(this.slot)
    }
    this.report()
  }

  private report (): void {
    if (!this.slot.isConnected || this.state.phase.kind !== 'installed' || this.state.phase.card.builtIn || !this.state.phase.card.hasGui) return
    const { x, y, width, height } = this.slot.getBoundingClientRect()
    void this.state.place({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) })
  }
}
