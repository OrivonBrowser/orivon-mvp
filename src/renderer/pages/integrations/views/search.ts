// The Search page: what the address bar searches with, the Web3 and the Web2 apart. Over two panels (one for each mode, each a list of its
// engines, one chosen) stands the switch that says which mode the bar searches in, and over that the PATH strip of what a search typed now
// does. The mode and each mode's engine are Settings' own `search.*` values, read and written through the `settings` request Settings'
// Search section sends, so the two pages and the address bar's button never disagree (`search-settings.ts`); each mode keeps its own engine,
// and choosing one here changes no other. The engines are the registry's search rows, which keep their page, their switch and their Remove
// in the row's menu (`search-menu.ts`). A site's engine is a row of the Web2 panel, and the person's own address is its last choice.
import { internalBridge } from '../../shared/bridge.js'
import { h, replaceChildren } from '../../shared/dom.js'
import { globeIcon } from '../../shared/globe-icon.js'
import { webIcon } from '../../shared/icons.js'
import { linkIcon } from '../../shared/integration-icons.js'
import { serviceIcon } from '../../shared/service-icon.js'
import { CUSTOM_ENGINE_WORDS } from '../path-model.js'
import { CUSTOM_ENGINE, CUSTOM_HELP, MODES, MODE_NAME, customAddressProblem, searchPage } from '../search-model.js'
import type { CustomOption, EngineOption, EnginePanel, SearchKey, SearchMode, SearchPage } from '../search-model.js'
import type { PageContext, Snapshot, TypeView } from '../types.js'
import { pathStrip } from './path-strip.js'
import { markCell, remark } from './row.js'
import { engineControls } from './search-menu.js'
import { SearchSettings } from './search-settings.js'

const MODE_HELP = 'You can also switch with the Web3 or Web2 button in the address bar while you type.'
const FOOT = 'Each mode keeps its own default, so switching between Web3 and Web2 never changes the engine of the other.'
const NOT_TAKEN = 'Orivon did not take that choice.'
/** Settings' words for an address a search cannot go to. */
const ADDRESS_REFUSED = 'That is not an address this can search with. It must start with https:// and contain %s where the search goes.'
const CUSTOM_SMALL = 'Your own https address, with %s where your words go'

let followed: SearchSettings | null = null
let current: PageContext | null = null
let failed = false
/** What the person typed in the field of their own address and main has not taken yet, and main's refusal of it: kept across a draw. */
let draft: string | null = null
let refused = false
/** The row elements of the last draw, with the mark each wears, so a verdict that lands is drawn where they stand. */
let drawn = new Map<string, { readonly mark: string, readonly element: HTMLElement }>()

const globe = (): SVGSVGElement => { const el = globeIcon(); el.classList.add('icon'); return el }
const modeGlyph = (mode: SearchMode): SVGSVGElement => mode === 'web3' ? webIcon() : globe()

/** Writes one setting; a refusal is said above the page and the page is drawn again from what main holds, so a radio that was refused goes back. */
function choose (ctx: PageContext, key: SearchKey, value: string): void {
  void followed?.set(key, value).then((taken) => {
    ctx.say(taken ? null : NOT_TAKEN)
    if (!taken) ctx.repaint()
  })
}

function modeSwitch (page: SearchPage, ctx: PageContext): HTMLElement {
  const label = h('span', { id: 'search-mode-label', className: 'engine-switch-label cond', textContent: 'Address bar searches' })
  const options = MODES.map((mode) => {
    const input = h('input', { type: 'radio', name: 'search-mode', value: mode, className: 'seg-input visually-hidden', checked: mode === page.mode, onchange: () => { if (input.checked) choose(ctx, 'search.mode', mode) } })
    input.setAttribute('aria-label', `Address bar searches the ${MODE_NAME[mode]}`)
    input.dataset['focus'] = `search:mode:${mode}`
    return h('label', { className: 'seg-opt' }, input, modeGlyph(mode), h('span', { textContent: MODE_NAME[mode] }))
  })
  const group = h('div', { className: 'seg', role: 'radiogroup' }, ...options)
  group.setAttribute('aria-labelledby', 'search-mode-label')
  return h('div', { className: 'engine-switch' }, label, group, h('p', { className: 'engine-switch-help', textContent: MODE_HELP }))
}

/** The radio of an engine of `mode`: native, so the arrow keys move through the group and the choice is the group's one. */
function radio (mode: SearchMode, engine: string, focus: string, checked: boolean, disabled: boolean, label: string, key: SearchKey, ctx: PageContext): HTMLInputElement {
  const input = h('input', { type: 'radio', name: `search-${mode}`, className: 'engine-radio', checked, disabled, onchange: () => { if (input.checked) choose(ctx, key, engine) } })
  input.setAttribute('aria-label', `${label} as the ${MODE_NAME[mode]} search engine${checked ? ', the default' : ''}`)
  input.dataset['focus'] = focus
  return input
}

const chip = (words: string): HTMLElement => h('span', { className: 'engine-chip', textContent: words })

function engineRow (option: EngineOption, mode: SearchMode, ctx: PageContext): HTMLElement {
  const { row } = option
  const engine = row.search?.engine ?? row.id
  const place = `search:${mode}:${engine}`
  const input = radio(mode, engine, `${place}:radio`, option.chosen, !option.open, row.name, mode === 'web3' ? 'search.web3Engine' : 'search.engine', ctx)
  const text = h('div', { className: 'row-main' },
    h('div', { className: 'row-nameline' }, h('span', { className: 'row-name', textContent: row.name }), markCell(row)),
    option.small === '' ? null : h('span', { className: 'row-origin engine-small', textContent: option.small }),
    option.problem === undefined ? null : h('span', { className: 'engine-problem', textContent: option.problem }))
  const classes = ['irow', 'engine-opt', option.chosen ? 'on' : '', row.state === 'off' ? 'off' : '', row.turnedOff === undefined ? '' : 'turned-off']
  const item = h('div', { className: classes.filter((each) => each !== '').join(' ') },
    h('label', { className: 'engine-main' }, input, serviceIcon(row.icon, row.name, 'row-tile', 'div', row.iconUrl), text, option.chosen ? chip('Default') : option.open ? null : chip('Off')),
    engineControls(row, ctx, place))
  drawn.set(row.id, { mark: JSON.stringify(row.mark) ?? '', element: item })
  return item
}

/** The field of the person's own address, and what is wrong with it as it is typed. Main takes it when the person is done (Enter, or leaving the box), as Settings' own field does, and says if it cannot. */
function customField (option: CustomOption, ctx: PageContext): HTMLElement {
  const input = h('input', { className: 'text engine-custom-input', type: 'text', value: draft ?? option.url, placeholder: 'https://... with %s where your words go', maxLength: 2048, spellcheck: false, autocomplete: 'off' })
  input.setAttribute('aria-label', CUSTOM_ENGINE_WORDS)
  input.setAttribute('aria-describedby', 'search-custom-help')
  input.dataset['focus'] = 'search:custom:field'
  const problem = h('p', { className: 'engine-custom-problem', role: 'alert' })
  const say = (words: string | null): void => { problem.textContent = words ?? ''; input.setAttribute('aria-invalid', words === null ? 'false' : 'true') }
  say(refused ? ADDRESS_REFUSED : customAddressProblem(input.value))
  input.addEventListener('input', () => { draft = input.value; refused = false; say(customAddressProblem(input.value)) })
  input.addEventListener('change', () => {
    void followed?.set('search.customUrl', input.value.trim()).then((taken) => {
      refused = !taken
      if (taken) draft = null
      ctx.repaint()
    })
  })
  return h('div', { className: 'engine-custom' }, h('p', { id: 'search-custom-help', className: 'engine-custom-help', textContent: CUSTOM_HELP }), input, problem)
}

function customRow (option: CustomOption, ctx: PageContext): HTMLElement {
  const input = radio('web2', CUSTOM_ENGINE, 'search:custom:radio', option.chosen, false, CUSTOM_ENGINE_WORDS, 'search.engine', ctx)
  const tile = h('div', { className: 'engine-glyph' }, linkIcon())
  tile.setAttribute('aria-hidden', 'true')
  const text = h('div', { className: 'row-main' },
    h('div', { className: 'row-nameline' }, h('span', { className: 'row-name', textContent: CUSTOM_ENGINE_WORDS })),
    h('span', { className: 'row-origin engine-small', textContent: CUSTOM_SMALL }))
  return h('div', { className: option.chosen ? 'engine-opt custom on' : 'engine-opt custom' },
    h('label', { className: 'engine-main' }, input, tile, text, option.chosen ? chip('Default') : null),
    option.chosen ? customField(option, ctx) : null)
}

function panel (shown: EnginePanel, ctx: PageContext): HTMLElement {
  const titleId = `search-${shown.mode}-title`
  const head = h('div', { className: 'engine-panel-head' },
    h('span', { className: 'engine-panel-glyph' }, modeGlyph(shown.mode)),
    h('h3', { id: titleId, className: 'cond', textContent: shown.title }),
    h('span', { className: 'engine-panel-status', textContent: shown.status }))
  const list = h('div', { className: 'rows cards engine-list', role: 'radiogroup' }, ...shown.options.map((option) => option.kind === 'row' ? engineRow(option, shown.mode, ctx) : customRow(option, ctx)))
  list.setAttribute('aria-label', `${MODE_NAME[shown.mode]} search engine`)
  const section = h('section', { className: shown.used ? 'engine-panel used' : 'engine-panel' }, head, h('p', { className: 'engine-panel-sub', textContent: shown.sub }), list)
  section.setAttribute('aria-labelledby', titleId)
  return section
}

/** Starts following the settings, once for each visit to the page. */
function follow (): SearchSettings {
  if (followed !== null) return followed
  const settings = new SearchSettings(internalBridge(), () => { current?.repaint() })
  followed = settings
  const read = (): void => { void settings.load().then(() => { failed = false }, () => { failed = true; current?.repaint() }) }
  read()
  return settings
}

/** Draws the marks `snapshot` gives where the rows stand; false when a row has no element there, which the page answers by drawing again. */
function remarkKept (snapshot: Snapshot): boolean {
  if (followed?.loaded !== true) return false
  for (const row of snapshot.rows) {
    if (row.type !== 'search' || row.search === undefined) continue
    const held = drawn.get(row.id)
    if (held === undefined) return false
    const mark = JSON.stringify(row.mark) ?? ''
    if (held.mark === mark) continue
    remark(held.element, row)
    drawn.set(row.id, { mark, element: held.element })
  }
  return true
}

export const searchView: TypeView = {
  render: (root, _info, ctx) => {
    current = ctx
    const settings = follow()
    drawn = new Map()
    if (!settings.loaded) {
      replaceChildren(root, h('p', { className: 'muted', textContent: failed ? 'Your search settings could not be read.' : 'Reading your search settings...' }))
      return
    }
    const page = searchPage(ctx.snapshot.rows, settings.values())
    replaceChildren(root, h('div', { className: 'search-page' },
      pathStrip(page.path),
      modeSwitch(page, ctx),
      h('div', { className: 'engine-panels' }, ...page.panels.map((each) => panel(each, ctx))),
      h('p', { className: 'engine-foot', textContent: FOOT })))
  },
  leave: () => {
    followed?.end()
    followed = null
    current = null
    failed = false
    draft = null
    refused = false
    drawn = new Map()
  },
  remark: (snapshot) => remarkKept(snapshot)
}
