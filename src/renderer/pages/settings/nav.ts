// What the sidebar draws beside each section: its icon, and which of the three
// muted groups it falls under. Kept here, apart from main.ts's rendering and
// sections/index.ts's ordering, so a new section only has to be added to one
// list of icons and one map of groups, not worked into the drawing code.
import { h } from '../shared/dom.js'
import { accessibilityIcon, appearanceIcon, appsIcon, bugIcon, compassIcon, databaseIcon, developerIcon, downloadIcon, fileIcon, gaugeIcon, homeIcon, infoIcon, keyboardIcon, keyIcon, mapPinIcon, pinIcon, privacyIcon, profilesIcon, searchGlassIcon, slidersIcon, tabsIcon, tunnelIcon, webIcon } from '../shared/icons.js'
import { networkTreeIcon } from '../shared/integration-icons.js'
import type { Section } from './model.js'

export const NAV_ICON: Readonly<Record<string, () => SVGSVGElement>> = {
  appearance: appearanceIcon,
  search: searchGlassIcon,
  'default-browser': compassIcon,
  startup: homeIcon,
  content: fileIcon,
  accessibility: accessibilityIcon,
  tabs: tabsIcon,
  downloads: downloadIcon,
  profiles: profilesIcon,
  privacy: privacyIcon,
  tunnels: tunnelIcon,
  sites: slidersIcon,
  passwords: keyIcon,
  addresses: mapPinIcon,
  apps: appsIcon,
  integrations: networkTreeIcon,
  web3: webIcon,
  'swarm-storage': databaseIcon,
  pinning: pinIcon,
  performance: gaugeIcon,
  shortcuts: keyboardIcon,
  developer: developerIcon,
  about: infoIcon,
  report: bugIcon
}

/** Three groups over the sections: what you are browsing with, who and what
 * may act on your behalf, and everything past everyday use. Relies on
 * sections/index.ts keeping its sections in this order -- a section moved out
 * of its neighbours here would read as belonging to the wrong group. */
const NAV_GROUP: Readonly<Record<string, string>> = {
  appearance: 'Browsing',
  search: 'Browsing',
  'default-browser': 'Browsing',
  startup: 'Browsing',
  content: 'Browsing',
  accessibility: 'Browsing',
  tabs: 'Browsing',
  downloads: 'Browsing',
  profiles: 'Privacy and accounts',
  privacy: 'Privacy and accounts',
  tunnels: 'Privacy and accounts',
  sites: 'Privacy and accounts',
  passwords: 'Privacy and accounts',
  addresses: 'Privacy and accounts',
  apps: 'Privacy and accounts',
  integrations: 'Privacy and accounts',
  web3: 'Privacy and accounts',
  performance: 'Advanced',
  shortcuts: 'Advanced',
  developer: 'Advanced',
  about: 'Advanced',
  report: 'Advanced'
}

/** The group heading to draw above `section`, or null when it shares its group with the one before it. */
export function groupLabelFor (section: Section, previous: Section | undefined): string | null {
  const group = NAV_GROUP[section.id]
  if (group === undefined) return null
  const previousGroup = previous === undefined ? undefined : NAV_GROUP[previous.id]
  return group === previousGroup ? null : group
}

/** The amber dot at the end of a section's line when something in the section needs the person. */
export function attentionDot (): HTMLElement {
  return h('span', { className: 'dot warn', title: 'Something needs your attention' })
}
