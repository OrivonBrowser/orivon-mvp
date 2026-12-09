import { describe, expect, it } from 'vitest'
import { GUI_IDS, ROW_IDS } from '../ids.js'
import { SWARM_GUI_PAGE } from '../page.js'
import { SWARM_GUI, SWARM_GUI_SCRIPT_PATH } from '../paths.js'
import { GUI_INTRO, GUI_TITLE, LIMIT_HELP, LIMIT_LABEL, OWN_HELP, OWN_LABEL, STORAGE_HELP, STORAGE_LABEL, UPLOADS_HELP, UPLOADS_LABEL } from '../words.js'

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

describe('the Swarm package\'s own page', () => {
  it('is the file the manifest names, with the script the packet bundles beside it', () => {
    expect(SWARM_GUI).toBe('gui.html')
    expect(SWARM_GUI_SCRIPT_PATH).toBe('/gui.js')
    expect(SWARM_GUI_PAGE).toContain(`<script src="${SWARM_GUI_SCRIPT_PATH}"></script>`)
  })

  it('is titled Swarm storage and says in a sentence what is kept where and what a node of one\'s own is for', () => {
    expect(GUI_TITLE).toBe('Swarm storage')
    expect(SWARM_GUI_PAGE).toContain(`<h1>${GUI_TITLE}</h1>`)
    expect(GUI_INTRO).toMatch(/This browser's own Swarm node buys none/)
    expect(SWARM_GUI_PAGE).toContain(escaped(GUI_INTRO))
  })

  it('has the storage, the uploads, the node of one\'s own and the upload limit as rows of one card, in that order, each with the id the specs find it by', () => {
    const order = [ROW_IDS.batches, ROW_IDS.uploads, ROW_IDS.own, ROW_IDS.limit].map((id) => SWARM_GUI_PAGE.indexOf(`id="${id}"`))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(ROW_IDS).toEqual({ batches: 'row-swarm-storage-batches', uploads: 'row-swarm-storage-publishing', own: 'row-swarm-own-node', limit: 'row-swarm-storage-uploads' })
    for (const words of [STORAGE_LABEL, STORAGE_HELP, UPLOADS_LABEL, UPLOADS_HELP, OWN_LABEL, LIMIT_LABEL, LIMIT_HELP]) expect(SWARM_GUI_PAGE).toContain(escaped(words))
  })

  it('says the browser holds every feed key and signs every feed update, and that the person\'s own node is asked directly when it is on this computer or their home network', () => {
    expect(OWN_HELP).toMatch(/The browser still holds every feed key and signs every feed update/)
    expect(OWN_HELP).toMatch(/A node on this computer or your home network is asked directly, never through a tunnel/)
    expect(SWARM_GUI_PAGE).toContain(escaped(OWN_HELP))
  })

  it('keeps the uploads row hidden until the page has an upload to show', () => {
    expect(SWARM_GUI_PAGE).toMatch(new RegExp(`id="${ROW_IDS.uploads}" hidden`))
    expect(SWARM_GUI_PAGE).toMatch(new RegExp(`<ul class="storage-uploads" id="${GUI_IDS.uploads}"></ul>`))
  })

  it('has every control its script finds, each off until the node\'s page has answered', () => {
    for (const id of [GUI_IDS.refresh, GUI_IDS.own.address, GUI_IDS.own.token, GUI_IDS.own.check, GUI_IDS.own.builtin, GUI_IDS.own.own]) expect(SWARM_GUI_PAGE, id).toMatch(new RegExp(`id="${id}"[^>]* disabled`))
    for (const id of [GUI_IDS.status, GUI_IDS.nodeLine, GUI_IDS.batches, GUI_IDS.own.state, GUI_IDS.own.tokenHint, GUI_IDS.own.actions]) expect(SWARM_GUI_PAGE, id).toContain(`id="${id}"`)
  })

  it('draws the token in a password box that completes nothing, and holds no token, address or node of its own in the document', () => {
    expect(SWARM_GUI_PAGE).toMatch(new RegExp(`<input[^>]*type="password"[^>]*id="${GUI_IDS.own.token}"[^>]*autocomplete="off"`))
    expect(SWARM_GUI_PAGE).toMatch(new RegExp(`<input[^>]*id="${GUI_IDS.own.address}"[^>]*autocomplete="off"`))
    for (const id of [GUI_IDS.own.address, GUI_IDS.own.token]) expect(SWARM_GUI_PAGE).not.toMatch(new RegExp(`id="${id}"[^>]* value=`))
  })

  it('presses the browser\'s own node until the node\'s page says otherwise, and names the group of the two', () => {
    expect(SWARM_GUI_PAGE).toMatch(new RegExp(`id="${GUI_IDS.own.builtin}" aria-pressed="true"`))
    expect(SWARM_GUI_PAGE).toMatch(new RegExp(`id="${GUI_IDS.own.own}" aria-pressed="false"`))
    expect(SWARM_GUI_PAGE).toContain('role="group" aria-label="Which node publishes"')
  })

  it('loads nothing from outside the bundle: one script of its own path, an inline sheet, no frame, no link, no form, no handler', () => {
    expect([...SWARM_GUI_PAGE.matchAll(/<script[^>]*>/g)].map((each) => each[0])).toEqual([`<script src="${SWARM_GUI_SCRIPT_PATH}">`])
    expect(SWARM_GUI_PAGE).toMatch(/<style>/)
    expect(SWARM_GUI_PAGE).not.toMatch(/<(iframe|link|img|form|a)\b|\bon[a-z]+=/i)
    expect(SWARM_GUI_PAGE).not.toMatch(/src="https?:|href=/i)
  })
})
