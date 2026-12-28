// Rows and a registry for the specs of the dashboard's choice, service and commands.
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'

export const SITE = 'https://dash.eth'
export const DASH_ID = `${SITE}#home`

export const builtinRow = (over: Partial<IntegrationEntry> = {}): IntegrationEntry => ({
  id: 'builtin:newtab', type: 'dashboard', key: 'dashboard', builtIn: true, name: 'Orivon new tab', scope: 'browser', state: 'on', order: 0, installedAt: 0, ...over
})

export const declaration: Integration = { type: 'dashboard', id: 'home', name: 'Home', entry: 'home.html' }

export const installedRow = (over: Partial<IntegrationEntry> = {}): IntegrationEntry => ({
  id: DASH_ID,
  principal: `integration:${DASH_ID}` as never,
  type: 'dashboard',
  key: 'dashboard',
  origin: SITE,
  builtIn: false,
  name: 'Home',
  scope: 'browser',
  state: 'on',
  order: 1,
  declaration,
  declarationHash: 'a'.repeat(64),
  installedAt: 1,
  ...over
})
