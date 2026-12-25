import { describe, expect, it } from 'vitest'
import { GUI_IDS, PINNING_IDS } from '../ids.js'
import { IPFS_GUI_PAGE } from '../page.js'
import { IPFS_GUI, IPFS_GUI_SCRIPT_PATH } from '../paths.js'
import { GATEWAYS, NAME_SERVICES } from '../../integration/declaration.js'
import { ANNOUNCE_HELP, ANNOUNCE_LABEL, LOOKUP_HELP, LOOKUP_LABEL, PINNING_FORGET_HELP, PINNING_HELP, PINNING_INTRO, RELAY_HELP } from '../words.js'

const LINKABLE = 'Every site published from this browser is announced under one node identity, so they can be linked to each other.'

describe('the package\'s own page', () => {
  it('is the file the manifest names, with the script the packet bundles beside it', () => {
    expect(IPFS_GUI).toBe('gui.html')
    expect(IPFS_GUI_SCRIPT_PATH).toBe('/gui.js')
    expect(IPFS_GUI_PAGE).toContain(`<script src="${IPFS_GUI_SCRIPT_PATH}"></script>`)
  })

  it('has the lookup switch, the relay and the announcing switch, in that order, each with the id its script finds, and each off until the node has answered', () => {
    const order = [GUI_IDS.lookup, GUI_IDS.relay, GUI_IDS.announce].map((id) => IPFS_GUI_PAGE.indexOf(`id="${id}"`))
    expect(order.every((at) => at > 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    for (const id of [GUI_IDS.lookup, GUI_IDS.relay, GUI_IDS.announce]) expect(IPFS_GUI_PAGE).toMatch(new RegExp(`id="${id}"[^>]* disabled`))
  })

  it('has the pinning form (address, gateway, token, Connect) and the connected lines (host, Forget), each with the id its script finds', () => {
    for (const id of Object.values(PINNING_IDS)) expect(IPFS_GUI_PAGE, id).toContain(`id="${id}"`)
    expect(IPFS_GUI_PAGE).toMatch(new RegExp(`<input[^>]*type="password"[^>]*id="${PINNING_IDS.token}"|<input[^>]*id="${PINNING_IDS.token}"[^>]*type="password"`))
    expect(IPFS_GUI_PAGE).toMatch(new RegExp(`<input[^>]*id="${PINNING_IDS.token}"[^>]*autocomplete="off"`))
  })

  it('holds no token, address or service of its own in the document: the boxes start empty and off until the browser has answered', () => {
    for (const id of [PINNING_IDS.url, PINNING_IDS.gateway, PINNING_IDS.token]) {
      expect(IPFS_GUI_PAGE).toMatch(new RegExp(`id="${id}"[^>]* disabled`))
      expect(IPFS_GUI_PAGE).not.toMatch(new RegExp(`id="${id}"[^>]* value=`))
    }
  })

  it('loads nothing from outside the bundle: one script of its own path, an inline sheet, no frame, no link, no address', () => {
    expect([...IPFS_GUI_PAGE.matchAll(/<script[^>]*>/g)].map((each) => each[0])).toEqual([`<script src="${IPFS_GUI_SCRIPT_PATH}">`])
    expect(IPFS_GUI_PAGE).toMatch(/<style>/)
    expect(IPFS_GUI_PAGE).not.toMatch(/<(iframe|link|img|form)\b|https?:\/\/|\bon[a-z]+=/i)
  })

  it('names the gateways and the name services the package asks, by host and from its declaration, so they are on its page and not in the browser\'s Settings', () => {
    const line = new RegExp(`<p class="muted" id="${GUI_IDS.servers}">([^<]*)</p>`).exec(IPFS_GUI_PAGE)?.[1] ?? ''
    for (const address of [...GATEWAYS, ...NAME_SERVICES]) expect(line, address).toContain(new URL(address).hostname)
    expect(line).not.toMatch(/https?:/)
    expect(line).toMatch(/only for a site you load through them/)
  })

  it('says in a sentence what the lookup service learns', () => {
    expect(LOOKUP_LABEL).toBe('Use a lookup service to find IPFS sites faster')
    expect(LOOKUP_HELP).toMatch(/learn which sites you look up/)
  })

  it('says a relay is optional, that visitors reach the site at this computer\'s own address by default, and what a relay can see', () => {
    expect(RELAY_HELP).toMatch(/A relay is optional/)
    expect(RELAY_HELP).toMatch(/Visitors reach a site published here at this computer's own address/)
    expect(RELAY_HELP).toMatch(/the relay sees this computer's address and every visitor's traffic/)
    expect(RELAY_HELP).not.toMatch(/nothing is announced/)
  })

  it('says every site published from this browser can be linked, what keeping sites announced does and costs, what turning it off does and when a site is reachable', () => {
    expect(ANNOUNCE_HELP).toContain(LINKABLE)
    expect(ANNOUNCE_LABEL).toBe('Keep published sites announced')
    for (const words of [/keeps its IPFS node running while Orivon runs/, /announces and renews/, /about 180 MiB received a day for one published site/, /hourly refresh of the node's list of peers/, /a few MiB/, /Off, nothing is announced or renewed/, /unreachable and their names lapse within about two days/, /Nothing is deleted, and turning it on again resumes/, /reachable only while Orivon is running/, /no secret store on this computer, a name lasts only until Orivon quits/, /A change applies at once/]) expect(ANNOUNCE_HELP).toMatch(words)
  })

  it('tells the person, in the pinning section, where the token goes and what must stay on', () => {
    expect(PINNING_HELP).toMatch(/token goes only to the service's own address/)
    expect(PINNING_HELP).toMatch(/This computer must stay on/)
    expect(IPFS_GUI_PAGE).toContain(PINNING_HELP.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'))
  })

  it('promises no copy the browser does not ask for: a publish sends the service nothing, and a Delete releases nothing there', () => {
    expect(PINNING_HELP).toMatch(/Publishing a site sends the service nothing/)
    expect(PINNING_HELP).toMatch(/add its content id at the service yourself/)
    expect(PINNING_INTRO).not.toMatch(/keeps a copy of a site you published/)
    expect(PINNING_FORGET_HELP).toMatch(/neither does deleting a site/)
  })

  it('draws every word it shows as text: a label or help with a tag in it would be shown, not run', () => {
    expect(IPFS_GUI_PAGE).toContain(LOOKUP_HELP.replace(/&/g, '&amp;'))
  })
})
