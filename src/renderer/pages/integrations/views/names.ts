// Name resolution: each ending with its resolvers in the order they are asked, as the generic list draws it, but for a resolver that serves many. Its endings are listed together,
// and the chosen one is drawn whole under them, with every control an ending has. The choice is in the address (`/type/name-resolution?ending=.example`), so one can be linked and
// Back returns to it.
import { h } from '../../shared/dom.js'
import { resolversOff, chosenOf, namesPageOf } from '../names-model.js'
import type { EndingSet } from '../names-model.js'
import { pathFor } from '../router.js'
import type { Place } from '../router.js'
import type { IntegrationGroup, PageContext } from '../types.js'
import { sectionOf, typeList } from './type-list.js'
import type { GroupLayout, GroupParts } from './type-list.js'

/** The key under which a redraw gives the keyboard back to an ending's link. */
export const endingKey = (ending: string): string => `ending:${ending}`

function endingLink (group: IntegrationGroup, chosen: boolean, ctx: PageContext): HTMLElement {
  const href = pathFor({ view: 'type', type: group.type, ending: group.key })
  const off = resolversOff(ctx.snapshot, group)
  const link = h('a', {
    className: off ? 'ending off' : 'ending',
    href,
    textContent: group.key,
    onclick: (event: MouseEvent) => {
      event.preventDefault()
      ctx.navigate(href, true)
      ctx.announce(`Names ending ${group.key}`)
    }
  })
  if (off) link.setAttribute('aria-label', `${group.key}, off`)
  if (chosen) link.setAttribute('aria-current', 'true')
  link.dataset['focus'] = endingKey(group.key)
  return link
}

function setSection (set: EndingSet, chosen: IntegrationGroup, ctx: PageContext, parts: GroupParts): HTMLElement {
  const list = h('ul', { className: 'endings' }, ...set.groups.map((group) => h('li', null, endingLink(group, group === chosen, ctx))))
  list.setAttribute('aria-label', `Endings ${set.name} serves`)
  return h('section', { className: 'ending-set' },
    h('h3', { className: 'set-head', textContent: `${String(set.groups.length)} endings of ${set.name}` }),
    h('p', { className: 'group-note', textContent: 'Choose an ending to see who answers its names, and to change it.' }),
    list,
    sectionOf(chosen, parts, ctx))
}

const NAMES_LAYOUT: GroupLayout = {
  body: (groups, ctx, place: Place, partsOf) => {
    const { apart, sets, other } = namesPageOf(ctx.snapshot, groups)
    const ending = place.view === 'type' ? place.ending : undefined
    const chosen = sets.map((set) => ({ set, group: chosenOf(set, ending) }))
    const whole = (group: IntegrationGroup): HTMLElement => sectionOf(group, partsOf(group), ctx)
    const element = h('div', { className: 'groups' },
      ...apart.map(whole),
      ...chosen.map(({ set, group }) => setSection(set, group, ctx, partsOf(group))),
      other === undefined ? null : whole(other))
    return { element, drawn: [...apart, ...chosen.map(({ group }) => group), ...(other === undefined ? [] : [other])] }
  }
}

export const namesView = typeList({}, NAMES_LAYOUT)
