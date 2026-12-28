// Every namespace and member an extension with every permission is given, against what Electron's own `chrome` holds here.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EXTENSION_MAIN_WORLD_APIS } from '../../extension-apis/apis.js'
import { inject, reset } from './harness.js'

vi.mock('electron', async () => (await import('./electron-mock.js')).electronMock)

const PERMISSIONS = [
  'bookmarks', 'cookies', 'history', 'notifications', 'offscreen', 'search', 'sidePanel', 'tabCapture', 'topSites',
  'webNavigation'
]

const events = 'onClicked onUserSettingsChanged'
const actions = 'setTitle getTitle setPopup getPopup setBadgeText getBadgeText setBadgeBackgroundColor ' +
  'getBadgeBackgroundColor getUserSettings openPopup setIcon enable disable'

const TABLE: Record<string, string> = {
  bookmarks: 'get getChildren getRecent getTree getSubTree search create move update remove removeTree onCreated onRemoved ' +
    'onChanged onMoved onChildrenReordered onImportBegan onImportEnded MAX_WRITE_OPERATIONS_PER_HOUR ' +
    'MAX_SUSTAINED_WRITE_OPERATIONS_PER_MINUTE',
  commands: 'getAll onCommand onChanged',
  contextMenus: 'create update remove removeAll onClicked',
  cookies: 'get getAll set remove getAllCookieStores onChanged',
  downloads: 'acceptDanger cancel download erase getFileIcon open pause removeFile resume search setUiOptions show ' +
    'showDefaultFolder onChanged onCreated onDeterminingFilename onErased',
  extension: 'isAllowedFileSchemeAccess isAllowedIncognitoAccess getViews',
  history: 'search getVisits addUrl deleteUrl deleteRange deleteAll onVisited onVisitRemoved',
  notifications: 'clear create getAll getPermissionLevel update onClicked onButtonClicked onClosed',
  offscreen: 'createDocument closeDocument hasDocument',
  permissions: 'contains getAll remove addHostAccessRequest removeHostAccessRequest request onAdded onRemoved',
  privacy: 'network services websites',
  search: 'query',
  sidePanel: 'setOptions getOptions setPanelBehavior getPanelBehavior getLayout open close onOpened onClosed',
  storage: 'managed',
  tabs: 'create get getCurrent getAllInWindow insertCSS query reload update remove goBack goForward executeScript ' +
    'onCreated onRemoved onUpdated onActivated onReplaced onDetached onAttached',
  tabCapture: 'getMediaStreamId getCapturedTabs onStatusChanged',
  topSites: 'get',
  userScripts: 'register unregister update configureWorld getScripts',
  webNavigation: 'getFrame getAllFrames onBeforeNavigate onCommitted onCompleted onCreatedNavigationTarget ' +
    'onDOMContentLoaded onErrorOccurred onHistoryStateUpdated onReferenceFragmentUpdated onTabReplaced',
  windows: 'WINDOW_ID_NONE WINDOW_ID_CURRENT get getCurrent getLastFocused getAll create update remove onCreated ' +
    'onRemoved onFocusChanged onBoundsChanged'
}

const DNR_METHODS = 'updateDynamicRules updateSessionRules updateEnabledRulesets setExtensionActionOptions getDynamicRules ' +
  'getSessionRules getEnabledRulesets getAvailableStaticRuleCount getMatchedRules testMatchOutcome isRegexSupported ' +
  'onRuleMatchedDebug'
const WEB_REQUEST = 'onBeforeRequest onBeforeSendHeaders onSendHeaders onHeadersReceived onAuthRequired onResponseStarted ' +
  'onBeforeRedirect onCompleted onErrorOccurred onActionIgnored handlerBehaviorChanged'

beforeEach(reset)

describe.each([
  { version: 2, ns: 'browserAction', actionKey: 'browser_action', runtime: 'connectNative sendNativeMessage openOptionsPage getContexts getManifest' },
  { version: 3, ns: 'action', actionKey: 'action', runtime: 'connectNative sendNativeMessage openOptionsPage getContexts getManifest' }
])('a manifest version $version extension with every permission', ({ version, ns, actionKey, runtime }) => {
  const page = (): any => inject({
    manifest: { manifest_version: version, [actionKey]: {}, permissions: PERMISSIONS }
  }, [...EXTENSION_MAIN_WORLD_APIS])

  it('is given each namespace of the table and no other', () => {
    const extra = ['declarativeNetRequest', 'webRequest', 'runtime', ns, ...(version === 3 ? ['i18n'] : [])]
    expect(Object.getOwnPropertyNames(page().chrome).sort()).toEqual([...Object.keys(TABLE), ...extra].sort())
  })

  it('is given each member of the table and no other', () => {
    const { chrome } = page()
    const action = `${actions} ${version === 3 ? events : 'onClicked'}`
    for (const [name, members] of Object.entries({ ...TABLE, [ns]: action })) {
      expect(Object.keys(chrome[name]).sort(), name).toEqual(members.split(' ').sort())
    }
    for (const name of DNR_METHODS.split(' ')) expect(chrome.declarativeNetRequest[name], name).toBeDefined()
    for (const name of WEB_REQUEST.split(' ')) expect(chrome.webRequest[name], name).toBeDefined()
    expect(Object.keys(chrome.runtime).sort()).toEqual(['id', ...runtime.split(' ')].sort())
    if (version === 3) expect(Object.keys(chrome.i18n)).toEqual(['getUILanguage', 'getAcceptLanguages', 'getMessage'])
  })
})

describe('gating', () => {
  const gated = [
    'action', 'browserAction', 'bookmarks', 'cookies', 'history', 'notifications', 'offscreen', 'search', 'sidePanel',
    'tabCapture', 'webNavigation'
  ]

  it('leaves a namespace as it was when the manifest does not ask for it', () => {
    const { chrome } = inject({}, [...EXTENSION_MAIN_WORLD_APIS])
    for (const name of gated) expect(chrome[name], name).toBeUndefined()
  })

  it('counts a required permission only, but for what Orivon\'s namespaces add', () => {
    const { chrome } = inject({ manifest: { manifest_version: 3, optional_permissions: PERMISSIONS } }, [...EXTENSION_MAIN_WORLD_APIS])
    for (const name of ['cookies', 'notifications', 'offscreen', 'tabCapture', 'webNavigation']) expect(chrome[name], name).toBeUndefined()
    for (const name of ['bookmarks', 'history', 'search', 'sidePanel']) expect(chrome[name], name).toBeDefined()
  })

  it('gives a document without runtime.id nothing that needs the manifest', () => {
    const { chrome } = inject({ runtime: { id: undefined }, manifest: { manifest_version: 3, action: {}, permissions: PERMISSIONS } })
    for (const name of [...gated, 'i18n']) expect(chrome[name], name).toBeUndefined()
    expect(chrome.tabs.query).toBeDefined()
  })
})
