import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fakeTab } from './fake-tab.js'

// permission-gate.ts imports { app, session } directly from 'electron' at
// module scope -- outside a real Electron process this cannot even be
// imported without mocking it first (same reasoning as tabs.test.ts and
// registry.test.ts). `fakeApp` is a REAL EventEmitter, not a bag of
// vi.fn() no-ops, because the second test below depends on actually
// firing 'session-created', the same way Electron itself would.
interface FakeSession {
  setPermissionRequestHandler: ReturnType<typeof vi.fn>
  setPermissionCheckHandler: ReturnType<typeof vi.fn>
  setDevicePermissionHandler: ReturnType<typeof vi.fn>
  setDisplayMediaRequestHandler: ReturnType<typeof vi.fn>
  on: EventEmitter['on']
  off: EventEmitter['off']
  emit: EventEmitter['emit']
}

function makeFakeSession (): FakeSession {
  return Object.assign(new EventEmitter(), {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    setDisplayMediaRequestHandler: vi.fn()
  })
}

// The profile directory the notification decisions live in, seeded before
// the gate first reads it: one site the person allowed on an earlier run.
const userData = mkdtempSync(join(tmpdir(), 'orivon-permission-gate-'))
const REMEMBERED_SITE = 'https://remembered.example'
writeFileSync(join(userData, 'notification-decisions.json'), JSON.stringify({ version: 1, origins: { [REMEMBERED_SITE]: 'allow' } }))

const fakeApp = Object.assign(new EventEmitter(), { getPath: (name: string) => name === 'userData' ? userData : '' })
// Every case installs the gate afresh, as a restart would: one listener each.
fakeApp.setMaxListeners(0)
const fakeDefaultSession = makeFakeSession()

vi.mock('electron', () => ({
  app: fakeApp,
  session: { defaultSession: fakeDefaultSession }
}))

// Nothing here may put a dialog or a notice on screen, and nothing may
// launch: every piece that would is replaced, and records what it was asked.
const WINDOW = vi.hoisted(() => ({ id: 'window' }))
const shell = vi.hoisted(() => ({
  confirmExternalLink: vi.fn(async (): Promise<boolean> => false),
  askSite: vi.fn(async (_kinds: readonly string[], _tab: object): Promise<'allow' | 'block' | 'dismiss'> => 'dismiss'),
  windowShowing: vi.fn((): object | undefined => WINDOW),
  noteExclusiveAccess: vi.fn()
}))
vi.mock('../../shell/external-link-prompt.js', () => ({ confirmExternalLink: shell.confirmExternalLink }))
vi.mock('../../site-settings/ask-site.js', () => ({ askSite: shell.askSite }))
vi.mock('../../shell/showing-window.js', () => ({ windowShowing: shell.windowShowing }))
vi.mock('../../shell/exclusive-access-notice.js', () => ({ noteExclusiveAccess: shell.noteExclusiveAccess }))

const { askExternalLink, permissionGateSubsystem, setNotificationsBlockedCheck } = await import('../permission-gate.js')
const { ALLOWED_PERMISSIONS } = await import('../allowed-permissions.js')
const { siteAsks } = await import('../site-asks.js')
const { bindDisplayMediaHandler } = await import('../display-media-handler.js')

// Electron's full permission vocabulary, merged from BOTH handler
// signatures (session.md's own two lists differ slightly: 'display-
// capture', 'keyboardLock', 'speaker-selection', 'window-management' and
// 'unknown' are request-only; 'hid', 'serial', 'usb' and 'deprecated-
// sync-clipboard-read' are check-only) -- every one, from either list,
// must deny unless ALLOWED names it.
const ALL_PERMISSIONS = [
  'clipboard-read', 'clipboard-sanitized-write', 'display-capture', 'fullscreen',
  'geolocation', 'idle-detection', 'media', 'mediaKeySystem', 'midi', 'midiSysex',
  'notifications', 'pointerLock', 'keyboardLock', 'screen-wake-lock', 'system-wake-lock', 'openExternal', 'speaker-selection',
  'storage-access', 'top-level-storage-access', 'window-management', 'unknown',
  'fileSystem', 'hid', 'serial', 'usb', 'deprecated-sync-clipboard-read',
  // Check-only names measured against a real page: Chromium asks for these
  // on every popup and every requestFullscreen(), whatever the page does.
  'automatic-fullscreen', 'web-app-installation'
]

/** The gate's allowlist, restated here rather than read back from the
 * implementation: a test that read the same constant the implementation does
 * would agree with it however it changed, which is the one thing this file
 * exists to stop. One case below pins the imported set to this list.
 * `fileSystem` is absent on purpose: it is allowed only with details naming
 * one file, which the matrix below never sends, and has its own cases. */
const ALLOWED = ['clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'keyboardLock']

/** The names the person is asked about, never answered from the allowlist:
 * their request handler waits on a dialog, so the synchronous matrix below
 * leaves them to their own cases. */
const ASKED = ['openExternal', 'notifications']

/** The names a per-site asker owns (`site-asks.ts`), restated here: `site-settings/electron-names.ts` is pinned to
 * this list below. The matrix leaves them to the asker's own cases, since an asker answers them and the gate's own
 * rules would not. */
const ASKED_PER_SITE: string[] = ['media', 'clipboard-read', 'deprecated-sync-clipboard-read', 'geolocation', 'midi', 'midiSysex', 'idle-detection', 'window-management']

// The details Electron passes for a File System Access operation, measured
// against a real page: every read and write reaches the check handler with
// `filePath`, `isDirectory` and `fileAccessType`.
const FILE = { filePath: '/home/person/freetube-subscriptions.db', isDirectory: false }
const DIRECTORY = { filePath: '/home/person', isDirectory: true }
const ACCESS_TYPES = ['readable', 'writable'] as const

/** Every name that must still deny -- derived, so a permission added to
 * ALL_PERMISSIONS is covered without anyone remembering to list it. */
const DENIED_PERMISSIONS = ALL_PERMISSIONS.filter((p) => !ALLOWED.includes(p) && !ASKED.includes(p) && !ASKED_PER_SITE.includes(p))

/** Asserts the whole matrix for one session: the allowlist is granted on
 * both handlers, everything else is refused on both, and no device
 * permission is ever granted. Shared by the two session cases below so
 * neither can drift into checking less than the other. */
function expectGateMatrix (handlers: { request: (p: string) => boolean, check: (p: string) => boolean, device: () => boolean }): void {
  for (const permission of DENIED_PERMISSIONS) {
    expect(handlers.request(permission)).toBe(false)
    expect(handlers.check(permission)).toBe(false)
  }
  for (const permission of ALLOWED) {
    expect(handlers.request(permission)).toBe(true)
    expect(handlers.check(permission)).toBe(true)
  }
  expect(handlers.device()).toBe(false)
}

/** Reads back whatever `denyByDefault` most recently installed on `target`
 * and exposes it as plain predicates, so a test can drive the same
 * handler shapes Electron itself would call. */
function installedHandlers (target: FakeSession): {
  request: (permission: string, details?: object) => boolean
  check: (permission: string, details?: object) => boolean
  device: () => boolean
  /** A request whose answer may wait on the person: resolves with it. */
  ask: (contents: object, permission: string, details: object) => Promise<boolean>
  checkFrom: (permission: string, origin: string, details?: object) => boolean
} {
  const requestHandler = target.setPermissionRequestHandler.mock.calls.at(-1)?.[0]
  const checkHandler = target.setPermissionCheckHandler.mock.calls.at(-1)?.[0]
  const deviceHandler = target.setDevicePermissionHandler.mock.calls.at(-1)?.[0]
  return {
    request: (permission, details = {}) => {
      let granted: boolean | undefined
      requestHandler(fakeTab(), permission, (result: boolean) => { granted = result }, details)
      return granted === true
    },
    check: (permission, details = {}) => checkHandler(fakeTab(), permission, 'https://example.com', details) === true,
    device: () => deviceHandler({}) === true,
    ask: async (contents, permission, details) => await new Promise<boolean>((resolve) => {
      requestHandler(contents, permission, resolve, details)
    }),
    checkFrom: (permission, origin, details = {}) => checkHandler(null, permission, origin, details) === true
  }
}

/** The gate as installed on the default session, freshly. */
function defaultSessionHandlers (): ReturnType<typeof installedHandlers> {
  permissionGateSubsystem.beforeReady?.()
  void permissionGateSubsystem.afterReady?.({} as never)
  return installedHandlers(fakeDefaultSession)
}

describe('permissionGateSubsystem', () => {
  it('is critical: the deny-by-default gate not installing must not boot a browser that silently approves everything', () => {
    expect(permissionGateSubsystem.critical).toBe(true)
  })

  it('allows outright exactly the names this file lists, in the module the gate reads', () => {
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual([...ALLOWED].sort())
  })

  it('denies every Electron permission but the allowlist on session.defaultSession', () => {
    permissionGateSubsystem.beforeReady?.()
    // afterReady takes a SubsystemContext, but this subsystem reads
    // nothing off it -- only `session.defaultSession`, module-level.
    void permissionGateSubsystem.afterReady?.({} as never)

    expectGateMatrix(installedHandlers(fakeDefaultSession))
  })

  // The two names that must never join the allowlist, asserted by name
  // rather than by falling out of DENIED_PERMISSIONS: writing the
  // clipboard needs the person to have just acted in the page, reading it
  // hands over whatever they last copied anywhere else.
  it('keeps both clipboard READ permissions denied, on both handlers', () => {
    permissionGateSubsystem.beforeReady?.()
    void permissionGateSubsystem.afterReady?.({} as never)

    const handlers = installedHandlers(fakeDefaultSession)
    for (const permission of ['clipboard-read', 'deprecated-sync-clipboard-read']) {
      expect(handlers.request(permission)).toBe(false)
      expect(handlers.check(permission)).toBe(false)
    }
  })

  // Guards the blast radius of the allowlist itself: a later edit that
  // adds a name gets a failing test naming it, rather than silently
  // widening what every page in the browser may do.
  it('allows exactly clipboard write, fullscreen, pointer lock and keyboard lock without asking, when no file is named', () => {
    permissionGateSubsystem.beforeReady?.()
    void permissionGateSubsystem.afterReady?.({} as never)

    const handlers = installedHandlers(fakeDefaultSession)
    const granted = ALL_PERMISSIONS.filter((permission) => !ASKED_PER_SITE.includes(permission) && (handlers.request(permission) || handlers.check(permission)))
    expect(granted).toEqual(['clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'keyboardLock'])
  })

  // `fullscreen` is safe to allow because Chromium only grants it to a page
  // the person just clicked in. `automatic-fullscreen` is the name that
  // waives that click, so allowing it would remove the whole basis.
  it('keeps automatic-fullscreen denied, on both handlers', () => {
    permissionGateSubsystem.beforeReady?.()
    void permissionGateSubsystem.afterReady?.({} as never)

    const handlers = installedHandlers(fakeDefaultSession)
    expect(handlers.request('automatic-fullscreen')).toBe(false)
    expect(handlers.check('automatic-fullscreen')).toBe(false)
  })

  // An import reads the file the person picked; an export writes the file
  // they chose to save as. Both arrive as one file, and both must pass.
  it('allows fileSystem for one file, to read or to write, on both handlers', () => {
    permissionGateSubsystem.beforeReady?.()
    void permissionGateSubsystem.afterReady?.({} as never)

    const handlers = installedHandlers(fakeDefaultSession)
    for (const fileAccessType of ACCESS_TYPES) {
      expect(handlers.check('fileSystem', { ...FILE, fileAccessType })).toBe(true)
      expect(handlers.request('fileSystem', { ...FILE, fileAccessType })).toBe(true)
    }
  })

  // A directory grant reaches every file beneath it, and details that do not
  // say "one file" are not trusted to mean it.
  it('refuses fileSystem for a directory, and whenever the details do not say it is one file', () => {
    permissionGateSubsystem.beforeReady?.()
    void permissionGateSubsystem.afterReady?.({} as never)

    const handlers = installedHandlers(fakeDefaultSession)
    for (const fileAccessType of ACCESS_TYPES) {
      expect(handlers.check('fileSystem', { ...DIRECTORY, fileAccessType })).toBe(false)
      expect(handlers.request('fileSystem', { ...DIRECTORY, fileAccessType })).toBe(false)
    }
    for (const details of [{}, { filePath: FILE.filePath }, { ...FILE, isDirectory: 'false' }]) {
      expect(handlers.check('fileSystem', details)).toBe(false)
      expect(handlers.request('fileSystem', details)).toBe(false)
    }
  })

  it('refuses a place the engine never hands a page, once however often the gate is installed', () => {
    const target = makeFakeSession()
    fakeApp.emit('session-created', target)
    const answer = vi.fn()
    target.emit('file-system-access-restricted', {}, { origin: 'https://site.example', isDirectory: true, path: '/home/somebody' }, answer)
    expect(answer.mock.calls).toEqual([['deny']])
    fakeApp.emit('session-created', target)
    target.emit('file-system-access-restricted', {}, { origin: 'https://site.example', isDirectory: false, path: '/etc/passwd' }, answer)
    expect(answer.mock.calls).toEqual([['deny'], ['deny']])
  })

  // Guards the order of the predicate: file details must widen fileSystem
  // and nothing else, so a name checked after `isDirectory` fails here.
  it('lets file details widen no permission but fileSystem', () => {
    permissionGateSubsystem.beforeReady?.()
    void permissionGateSubsystem.afterReady?.({} as never)

    const handlers = installedHandlers(fakeDefaultSession)
    const details = { ...FILE, fileAccessType: 'writable' }
    const granted = ALL_PERMISSIONS.filter((permission) => !ASKED_PER_SITE.includes(permission) && (handlers.request(permission, details) || handlers.check(permission, details)))
    expect(granted).toEqual(['clipboard-sanitized-write', 'fullscreen', 'pointerLock', 'keyboardLock', 'fileSystem'])
  })

  it('reaches a newly created per-origin partition session too, not just the default one', () => {
    permissionGateSubsystem.beforeReady?.()

    const partitionSession = makeFakeSession()
    // The real trigger is Electron's own session.fromPartition(), called
    // internally when a WebContentsView is constructed with
    // webPreferences.partition set -- exactly what tab-view.ts's
    // makeTabView() does for every non-dashboard tab. Electron fires
    // 'session-created' synchronously the first time that partition
    // string is seen; this emit stands in for that.
    fakeApp.emit('session-created', partitionSession)

    expectGateMatrix(installedHandlers(partitionSession))
  })

  // Both are granted with nothing of the browser's own on screen, so the
  // shell draws the notice; fullscreen is noted too, before it is answered,
  // so the shell sees the page enter.
  it('notes each exclusive-access grant for its notice, before answering it', () => {
    const handlers = defaultSessionHandlers()
    const order: string[] = []
    shell.noteExclusiveAccess.mockReset()
    shell.noteExclusiveAccess.mockImplementation((_contents: unknown, access: string) => { order.push(`note ${access}`) })
    const requestHandler = fakeDefaultSession.setPermissionRequestHandler.mock.calls.at(-1)?.[0]
    const contents = {}
    for (const permission of ['fullscreen', 'pointerLock', 'keyboardLock']) {
      requestHandler(contents, permission, (granted: boolean) => { order.push(`answer ${permission} ${String(granted)}`) }, {})
    }
    expect(order).toEqual([
      'note fullscreen', 'answer fullscreen true',
      'note pointerLock', 'answer pointerLock true',
      'note keyboardLock', 'answer keyboardLock true'
    ])
    expect(shell.noteExclusiveAccess.mock.calls.every(([noted]) => noted === contents)).toBe(true)
    expect(handlers.request('clipboard-sanitized-write')).toBe(true)
    expect(shell.noteExclusiveAccess).toHaveBeenCalledTimes(3)
    shell.noteExclusiveAccess.mockReset()
  })

  it('still answers a grant whose notice fails', () => {
    const handlers = defaultSessionHandlers()
    shell.noteExclusiveAccess.mockImplementationOnce(() => { throw new Error('no window') })
    expect(handlers.request('pointerLock')).toBe(true)
  })

  it('opens an external link only when the person allows it, asked in the tab that showed it', async () => {
    const handlers = defaultSessionHandlers()
    const details = { externalURL: 'mailto:someone@example.com', requestingUrl: 'https://shop.example/', isMainFrame: true }

    shell.confirmExternalLink.mockResolvedValueOnce(true)
    const tab = fakeTab()
    expect(await handlers.ask(tab, 'openExternal', details)).toBe(true)
    expect(shell.confirmExternalLink).toHaveBeenLastCalledWith({ contents: tab }, { scheme: 'mailto', url: 'mailto:someone@example.com', origin: 'https://shop.example' })

    shell.confirmExternalLink.mockResolvedValueOnce(false)
    expect(await handlers.ask(fakeTab(), 'openExternal', details)).toBe(false)
  })

  it('never offers a shown page\'s external link to another program, however the person would answer', async () => {
    const handlers = defaultSessionHandlers()
    shell.confirmExternalLink.mockClear()
    shell.confirmExternalLink.mockResolvedValue(true)
    const details = { externalURL: 'mailto:someone@example.com', requestingUrl: 'http://a.localhost:8080/', isMainFrame: true }
    expect(await handlers.ask(fakeTab('http://a.localhost:8080/', 'webview'), 'openExternal', details)).toBe(false)
    expect(shell.confirmExternalLink).not.toHaveBeenCalled()
    shell.confirmExternalLink.mockReset()
    shell.confirmExternalLink.mockResolvedValue(false)
  })

  it('never names the site in the address bar for a window a page embedded in it opened', async () => {
    const asked = async (frames: string[], referrer: string): Promise<object> => {
      const tab = Object.assign(fakeTab('https://shop.example/'), { mainFrame: { framesInSubtree: frames.map((origin) => ({ origin })) } })
      shell.confirmExternalLink.mockClear()
      await askExternalLink(tab as never, 'mailto:a@example.com', false, referrer)
      const [, question] = shell.confirmExternalLink.mock.calls[0] as unknown as [unknown, object]
      return question
    }
    const own = { scheme: 'mailto', url: 'mailto:a@example.com', origin: 'https://shop.example' }
    expect(await asked(['https://shop.example'], '')).toEqual(own)
    expect(await asked(['https://shop.example', 'https://ads.example'], 'https://shop.example/')).toEqual(own)
    expect(await asked(['https://shop.example', 'https://ads.example'], 'https://ads.example/')).toEqual({ ...own, origin: 'https://ads.example', frame: 'embedded' })
    expect(await asked(['https://shop.example', 'https://ads.example'], '')).toEqual({ ...own, frame: 'either' })
  })

  it('never lends a site\'s stored notification answer to a page an app shows in a webview', async () => {
    const handlers = defaultSessionHandlers()
    const details = { requestingUrl: `${REMEMBERED_SITE}/`, isMainFrame: true }
    expect(await handlers.ask(fakeTab(`${REMEMBERED_SITE}/`, 'webview'), 'notifications', details)).toBe(false)
    const checkHandler = fakeDefaultSession.setPermissionCheckHandler.mock.calls.at(-1)?.[0] as (...args: unknown[]) => boolean
    expect(checkHandler(fakeTab(`${REMEMBERED_SITE}/`, 'webview'), 'notifications', REMEMBERED_SITE, {})).toBe(false)
    expect(checkHandler(fakeTab(`${REMEMBERED_SITE}/`), 'notifications', REMEMBERED_SITE, {})).toBe(true)
  })

  it('watches every page\'s presses from the start, so the first one counts', async () => {
    permissionGateSubsystem.beforeReady?.()
    const tab = fakeTab()
    fakeApp.emit('web-contents-created', {}, tab)
    tab.touch('mouseDown')
    const { tabPromptState } = await import('../tab-prompts.js')
    expect(tabPromptState(tab).pressedAt).toEqual(expect.any(Number))
  })

  // The check handler is synchronous and cannot ask, so it never allows.
  it('never allows an external link from the check handler', () => {
    expect(defaultSessionHandlers().checkFrom('openExternal', 'https://shop.example/')).toBe(false)
  })

  it('never asks about a scheme that is not the OS\'s to open', async () => {
    const handlers = defaultSessionHandlers()
    shell.confirmExternalLink.mockClear()
    expect(await handlers.ask(fakeTab(), 'openExternal', { externalURL: 'file:///etc/passwd', requestingUrl: 'https://shop.example/', isMainFrame: true })).toBe(false)
    expect(shell.confirmExternalLink).not.toHaveBeenCalled()
  })

  it('asks a site about notifications once, and the check agrees with the answer from then on', async () => {
    const handlers = defaultSessionHandlers()
    const site = 'https://chat.example'
    const details = { requestingUrl: `${site}/room`, isMainFrame: true }
    expect(handlers.checkFrom('notifications', `${site}/`)).toBe(false)

    shell.askSite.mockClear()
    shell.askSite.mockResolvedValueOnce('allow')
    const tab = fakeTab(`${site}/room`)
    expect(await handlers.ask(tab, 'notifications', details)).toBe(true)
    expect(shell.askSite).toHaveBeenCalledWith(['notifications'], tab)
    expect(handlers.checkFrom('notifications', `${site}/`, { embeddingOrigin: `${site}/` })).toBe(true)

    expect(await handlers.ask(fakeTab(`${site}/room`), 'notifications', details)).toBe(true)
    expect(shell.askSite).toHaveBeenCalledTimes(1)
  })

  it('remembers a block, on every session, and the check agrees', async () => {
    const handlers = defaultSessionHandlers()
    const site = 'https://ads.example'
    shell.askSite.mockResolvedValueOnce('block')
    expect(await handlers.ask(fakeTab(`${site}/`), 'notifications', { requestingUrl: `${site}/`, isMainFrame: true })).toBe(false)

    const partitionSession = makeFakeSession()
    fakeApp.emit('session-created', partitionSession)
    const partition = installedHandlers(partitionSession)
    expect(partition.checkFrom('notifications', `${site}/`)).toBe(false)
    expect(await partition.ask(fakeTab(`${site}/`), 'notifications', { requestingUrl: `${site}/`, isMainFrame: true })).toBe(false)
  })

  it('answers from a decision made on an earlier run, read from the profile', async () => {
    const handlers = defaultSessionHandlers()
    shell.askSite.mockClear()
    expect(handlers.checkFrom('notifications', `${REMEMBERED_SITE}/`)).toBe(true)
    expect(await handlers.ask(fakeTab(`${REMEMBERED_SITE}/`), 'notifications', { requestingUrl: `${REMEMBERED_SITE}/`, isMainFrame: true })).toBe(true)
    expect(shell.askSite).not.toHaveBeenCalled()
  })

  it('refuses a site with no answer of its own, without asking, while sites.notifications is block', async () => {
    const handlers = defaultSessionHandlers()
    shell.askSite.mockClear()
    setNotificationsBlockedCheck(() => true)
    try {
      expect(await handlers.ask(fakeTab('https://new.example/'), 'notifications', { requestingUrl: 'https://new.example/', isMainFrame: true })).toBe(false)
      expect(shell.askSite).not.toHaveBeenCalled()
      // A site the person already allowed keeps its answer: the default only governs sites with none.
      expect(await handlers.ask(fakeTab(`${REMEMBERED_SITE}/`), 'notifications', { requestingUrl: `${REMEMBERED_SITE}/`, isMainFrame: true })).toBe(true)
    } finally {
      setNotificationsBlockedCheck(() => false)
    }
  })

  describe('per-site askers', () => {
    it('asks the registry first on both handlers, and uses its answer when it gives one', async () => {
      const handlers = defaultSessionHandlers()
      const request = vi.spyOn(siteAsks, 'request').mockReturnValue(Promise.resolve(true))
      const check = vi.spyOn(siteAsks, 'check').mockReturnValue(true)
      try {
        const contents = fakeTab()
        expect(await handlers.ask(contents, 'geolocation', { requestingUrl: 'https://a.example/' })).toBe(true)
        expect(request).toHaveBeenCalledWith(contents, 'geolocation', { requestingUrl: 'https://a.example/' })
        expect(handlers.check('geolocation')).toBe(true)
        expect(check).toHaveBeenCalledWith(expect.anything(), 'geolocation', 'https://example.com', {})
      } finally {
        request.mockRestore()
        check.mockRestore()
      }
    })

    it('can refuse a name the allowlist passes, because the registry answers first', async () => {
      const handlers = defaultSessionHandlers()
      const request = vi.spyOn(siteAsks, 'request').mockReturnValue(Promise.resolve(false))
      try {
        expect(await handlers.ask(fakeTab(), 'fullscreen', {})).toBe(false)
      } finally {
        request.mockRestore()
      }
    })

    it('falls through to its own rules when the registry has no answer', () => {
      const handlers = defaultSessionHandlers()
      const request = vi.spyOn(siteAsks, 'request').mockReturnValue(undefined)
      const check = vi.spyOn(siteAsks, 'check').mockReturnValue(undefined)
      try {
        expect(handlers.request('fullscreen')).toBe(true)
        expect(handlers.check('fullscreen')).toBe(true)
        expect(handlers.request('geolocation')).toBe(false)
        expect(handlers.check('geolocation')).toBe(false)
      } finally {
        request.mockRestore()
        check.mockRestore()
      }
    })

    it('leaves to the per-site asker exactly the names this file restates', async () => {
      const { SITE_ASKED_PERMISSIONS } = await import('../../site-settings/electron-names.js')
      expect([...SITE_ASKED_PERMISSIONS].sort()).toEqual([...ASKED_PER_SITE].sort())
    })

    it('answers a failed asker as a refusal of the request, never as an approval', async () => {
      const handlers = defaultSessionHandlers()
      const request = vi.spyOn(siteAsks, 'request').mockReturnValue(Promise.reject(new Error('prompt crashed')))
      try {
        expect(await handlers.ask(fakeTab(), 'geolocation', {})).toBe(false)
      } finally {
        request.mockRestore()
      }
    })

    it('tells the registry a request was granted only after Electron was told, and never for a refusal', async () => {
      const handlers = defaultSessionHandlers()
      const order: string[] = []
      const request = vi.spyOn(siteAsks, 'request').mockReturnValue(Promise.resolve(true))
      const afterGrant = vi.spyOn(siteAsks, 'afterGrant').mockImplementation(() => { order.push('afterGrant') })
      try {
        const contents = fakeTab()
        const details = { mediaTypes: [] }
        await handlers.ask(contents, 'media', details)
        order.push('callback-seen')
        expect(order).toEqual(['afterGrant', 'callback-seen'])
        expect(afterGrant).toHaveBeenCalledWith(contents, 'media', details)
        afterGrant.mockClear()
        request.mockReturnValue(Promise.resolve(false))
        await handlers.ask(contents, 'media', details)
        expect(afterGrant).not.toHaveBeenCalled()
      } finally {
        request.mockRestore()
        afterGrant.mockRestore()
      }
    })
  })

  describe('an extension page asking for a device', () => {
    const EXTENSION = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
    const request = { mediaTypes: ['video'], isMainFrame: true, securityOrigin: EXTENSION, requestingUrl: `${EXTENSION}/page.html` }

    it('is refused when no asker answers for it: a device request never rides on a tabCapture grant', async () => {
      const handlers = defaultSessionHandlers()
      expect(await handlers.ask(fakeTab(), 'media', request)).toBe(false)
      expect(await handlers.ask(fakeTab(), 'media', { ...request, mediaTypes: ['audio', 'video'] })).toBe(false)
      expect(handlers.checkFrom('media', `${EXTENSION}/`, { mediaType: 'video', isMainFrame: true })).toBe(false)
    })

    it('takes the registered asker\'s answer on both handlers, and a refusal of a failed one', async () => {
      const handlers = defaultSessionHandlers()
      const asked = vi.spyOn(siteAsks, 'request').mockReturnValue(Promise.resolve(true))
      const checked = vi.spyOn(siteAsks, 'check').mockReturnValue(true)
      try {
        expect(await handlers.ask(fakeTab(), 'media', request)).toBe(true)
        expect(handlers.checkFrom('media', `${EXTENSION}/`, { mediaType: 'video', isMainFrame: true })).toBe(true)
        asked.mockReturnValue(Promise.reject(new Error('sheet crashed')))
        expect(await handlers.ask(fakeTab(), 'media', request)).toBe(false)
      } finally {
        asked.mockRestore()
        checked.mockRestore()
      }
    })
  })

  describe('display capture', () => {
    it('refuses a media request with no device type when no asker owns it, and the display permission with it', () => {
      const handlers = defaultSessionHandlers()
      expect(handlers.request('media', { mediaTypes: [], isMainFrame: true, securityOrigin: 'https://a.example' })).toBe(false)
      expect(handlers.check('display-capture')).toBe(false)
      expect(handlers.request('display-capture')).toBe(false)
    })

    it('installs a display handler on every session that answers no stream until one is bound', () => {
      permissionGateSubsystem.beforeReady?.()
      void permissionGateSubsystem.afterReady?.({} as never)
      const handler = fakeDefaultSession.setDisplayMediaRequestHandler.mock.calls.at(-1)?.[0] as (request: object, callback: (streams: object) => void) => void
      const answers: object[] = []
      handler({}, (streams) => answers.push(streams))
      expect(answers).toEqual([{}])

      const bound = vi.fn((_request: object, callback: (streams: object) => void) => { callback({ video: 'v' }) })
      bindDisplayMediaHandler(bound as never)
      try {
        handler({ id: 1 }, (streams) => answers.push(streams))
        expect(answers.at(-1)).toEqual({ video: 'v' })
        expect(bound).toHaveBeenCalledOnce()
      } finally {
        bindDisplayMediaHandler(undefined)
      }
    })

    it('answers no stream, once, when the bound handler throws or answers twice', () => {
      permissionGateSubsystem.beforeReady?.()
      void permissionGateSubsystem.afterReady?.({} as never)
      const handler = fakeDefaultSession.setDisplayMediaRequestHandler.mock.calls.at(-1)?.[0] as (request: object, callback: (streams: object) => void) => void
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const answers: object[] = []
      try {
        bindDisplayMediaHandler((() => { throw new Error('boom') }) as never)
        handler({}, (streams) => answers.push(streams))
        bindDisplayMediaHandler(((_request: object, callback: (streams: object) => void) => { callback({ video: 'a' }); callback({ video: 'b' }) }) as never)
        handler({}, (streams) => answers.push(streams))
      } finally {
        bindDisplayMediaHandler(undefined)
        error.mockRestore()
      }
      expect(answers).toEqual([{}, { video: 'a' }])
    })

    it('does not log the throw Electron makes when an answer carries no stream: the page\'s call just fails', () => {
      permissionGateSubsystem.beforeReady?.()
      void permissionGateSubsystem.afterReady?.({} as never)
      const handler = fakeDefaultSession.setDisplayMediaRequestHandler.mock.calls.at(-1)?.[0] as (request: object, callback: (streams: object) => void) => void
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      try {
        expect(() => { handler({}, () => { throw new Error('Video was requested, but no video stream was provided') }) }).not.toThrow()
        expect(error).not.toHaveBeenCalled()
        bindDisplayMediaHandler(((_request: object, callback: (streams: object) => void) => { callback({ video: 'v' }) }) as never)
        handler({}, () => { throw new Error('refused') })
        expect(error).toHaveBeenCalledOnce()
      } finally {
        bindDisplayMediaHandler(undefined)
        error.mockRestore()
      }
    })
  })
})
