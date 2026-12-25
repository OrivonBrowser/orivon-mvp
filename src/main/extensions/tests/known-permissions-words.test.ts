import { describe, expect, it } from 'vitest'
import { permissionLine } from '../../../broker/policy/extension-manifest.js'
import { IMPLEMENTED_EXTENSION_PERMISSIONS } from '../extension-known-permissions.js'

/** Served names with no line, each because it reaches nothing the person has not just chosen to show it. */
const NO_LINE = new Set(['contextMenus', 'offscreen', 'sidePanel'])
/** Run by Orivon's own network rules rather than by Chromium, so not in the list above. */
const NETWORK_RULE_PERMISSIONS = ['declarativeNetRequest', 'declarativeNetRequestFeedback']

describe('every permission Orivon serves is named to the person', () => {
  it.each([...IMPLEMENTED_EXTENSION_PERMISSIONS, ...NETWORK_RULE_PERMISSIONS].filter((name) => !NO_LINE.has(name)))('%s has a line of words', (name) => {
    expect(permissionLine(name)).toBeDefined()
  })

  it('words the plain network-rule permission in Chrome\'s own words', () => {
    expect(permissionLine('declarativeNetRequest')).toBe('Block content on any page')
  })
})
