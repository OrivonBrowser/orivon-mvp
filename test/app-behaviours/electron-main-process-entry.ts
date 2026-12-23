// The main process of the built Electron app e2e-app-electron-main-process.test.ts serves: what it does with `app`, `BrowserWindow`, `Menu`, `dialog`, `webContents`, `session` and `nativeImage`, imported by the
// names the app writes. Each function on `window.el` runs one part and answers plain values the spec compares. The
// tab's page shows the first window; a page the build lists hidden is what a later window runs.

import { app, BrowserWindow, dialog, Menu, nativeImage, net, session } from 'electron'
import type { MenuItem, NativeImage } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'

type Plain = Record<string, unknown>

const failure = (error: unknown): { name: string, message: string } => ({ name: (error as Error).name, message: (error as Error).message })
const thrown = (run: () => unknown): unknown => { try { return { returned: run() } } catch (error) { return failure(error) } }
const rejected = async (promise: Promise<unknown>): Promise<unknown> => await promise.then((value) => ({ resolved: String(value) }), failure)
const until = async (test: () => boolean): Promise<void> => {
  for (let i = 0; i < 400 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 25))
}

const appLog: string[] = []
const readyAtStart = app.isReady()
app.on('ready', () => { appLog.push('ready') })
app.on('browser-window-created', (_event, window) => { appLog.push(`browser-window-created:${String(window.id)}`) })
app.on('web-contents-created', () => { appLog.push('web-contents-created') })

let main: BrowserWindow
const shows: string[] = []
let visibleBeforeShow = true
let loadedFirst: Promise<void> = Promise.resolve()
void app.whenReady().then(() => {
  main = new BrowserWindow({ width: 200, height: 100, show: false })
  main.on('show', () => { shows.push('show') })
  visibleBeforeShow = main.isVisible()
  loadedFirst = main.loadFile('index.html')
})

// ---- app and the tab's window

async function start (): Promise<Plain> {
  await app.whenReady()
  await loadedFirst
  main.show()
  await until(() => shows.length > 0)
  const bounds = main.getBounds()
  main.setSize(320, 240)
  main.setTitle('Titled by main')
  const lock = app.requestSingleInstanceLock()
  const userData = app.getPath('userData')
  const answer = {
    readyAtStart,
    ready: app.isReady(),
    name: app.getName(),
    version: app.getVersion(),
    packaged: app.isPackaged,
    lock,
    hasLock: app.hasSingleInstanceLock(),
    paths: {
      userDataIsAbsolute: userData.startsWith('/'),
      downloadsInUserData: app.getPath('downloads').startsWith(`${userData}/`),
      tempInUserData: app.getPath('temp').startsWith(`${userData}/`)
    },
    window: {
      id: main.id,
      visibleBeforeShow,
      visibleAfterShow: main.isVisible(),
      shows,
      sizeIsThePages: bounds.width === window.innerWidth && bounds.height === window.innerHeight,
      sizeAfterSetSize: JSON.stringify(main.getSize()) === JSON.stringify([window.innerWidth, window.innerHeight]),
      contentSize: JSON.stringify(main.getContentSize()) === JSON.stringify([window.innerWidth, window.innerHeight]),
      title: main.getTitle(),
      documentTitle: document.title,
      resizable: main.isResizable(),
      minimized: main.isMinimized()
    }
  }
  app.setName('Renamed')
  return { ...answer, renamed: app.getName() }
}

async function childWindows (): Promise<Plain> {
  const log: string[] = []
  const child = new BrowserWindow({ show: false, parent: main, width: 111 })
  const childId = child.id
  const seen = {
    ids: BrowserWindow.getAllWindows().map((window) => window.id),
    fromId: BrowserWindow.fromId(childId) === child,
    fromContents: BrowserWindow.fromWebContents(child.webContents) === child,
    visible: child.isVisible(),
    children: main.getChildWindows().length,
    parent: child.getParentWindow() === null ? null : child.getParentWindow() === main ? 'main' : 'another'
  }
  let refuse = true
  child.on('close', (event) => { log.push(refuse ? 'close-refused' : 'close'); if (refuse) event.preventDefault() })
  child.on('closed', () => { log.push('closed') })
  child.close()
  await new Promise((resolve) => setTimeout(resolve, 100))
  const stayed = !child.isDestroyed()
  refuse = false
  child.close()
  await until(() => log.includes('closed'))
  return { ...seen, childId, log, stayed, destroyed: child.isDestroyed(), left: BrowserWindow.getAllWindows().map((window) => window.id) }
}

// ---- webContents

/** What a reader of the file sees: its header, its one page and its end. */
async function pdf (view: BrowserWindow): Promise<Plain> {
  const text = Buffer.from(await view.webContents.printToPDF({})).toString('latin1')
  return { header: text.slice(0, 5), pages: text.match(/\/Type\s*\/Page\b/g)?.length ?? 0, ended: text.trimEnd().endsWith('%%EOF') }
}

async function picture (view: BrowserWindow): Promise<Plain> {
  const image = await view.webContents.capturePage()
  const { width, height } = image.getSize()
  return { empty: image.isEmpty(), sized: width > 0 && height > 0, png: image.toPNG().subarray(1, 4).toString('latin1') }
}

async function contents (): Promise<Plain> {
  const events: string[] = []
  const titles: string[] = []
  const view = new BrowserWindow({ show: false })
  const names = ['did-start-loading', 'did-start-navigation', 'did-frame-navigate', 'did-navigate', 'dom-ready', 'did-frame-finish-load', 'did-finish-load', 'did-stop-loading', 'did-fail-load'] as const
  for (const name of names) view.webContents.on(name as 'dom-ready', () => { events.push(name) })
  view.webContents.on('page-title-updated', (_event, title) => { titles.push(title) })
  const address = 'data:text/html,<title>Loaded</title><p id="said">written by main</p>'
  await view.loadFile('hidden.html')
  const listed = await view.webContents.executeJavaScript('document.querySelector("h1").textContent') as string
  events.length = 0
  titles.length = 0
  await view.loadURL(address)
  await until(() => events.includes('did-stop-loading'))
  const loadEvents = [...events]
  const run = async (code: string): Promise<unknown> => await view.webContents.executeJavaScript(code)
  const answer = {
    listed,
    loadEvents,
    url: view.webContents.getURL() === address,
    title: view.webContents.getTitle(),
    loading: view.webContents.isLoading(),
    read: await run('document.getElementById("said").textContent'),
    value: await run('({ sum: 2 + 3, list: [1, 2] })'),
    promised: await run('Promise.resolve("later")'),
    thrown: await rejected(run('throw new RangeError("in the page")')),
    rejects: await rejected(run('Promise.reject(new TypeError("refused in the page"))')),
    inTab: await main.webContents.executeJavaScript('document.querySelector("h1").textContent'),
    // A shim that cannot picture a page rejects these two, which the spec reads as the refusal.
    pdf: await pdf(view).catch(async (error: unknown) => await rejected(Promise.reject(error))),
    picture: await picture(view).catch(async (error: unknown) => await rejected(Promise.reject(error))),
    destroyed: false
  }
  await run('document.title = "Changed"')
  await until(() => titles.includes('Changed'))
  view.webContents.close()
  await until(() => view.webContents === null || view.webContents.isDestroyed())
  return { ...answer, titles, destroyed: view.webContents === null || view.webContents.isDestroyed() }
}

// ---- Menu

const clicks: Plain[] = []
let menu: Menu

function setMenu (): Plain {
  const record = (item: MenuItem, _window: unknown, event: { triggeredByAccelerator?: boolean }): void => {
    clicks.push({ id: item.id, checked: item.checked, byAccelerator: event.triggeredByAccelerator === true })
  }
  menu = Menu.buildFromTemplate([
    { label: 'File', submenu: [
      { id: 'save', label: 'Save', accelerator: 'CmdOrCtrl+S', click: record },
      { id: 'box', label: 'Box', type: 'checkbox', accelerator: 'CmdOrCtrl+Shift+K', click: record },
      { id: 'small', label: 'Small', type: 'radio', checked: true, accelerator: 'Alt+Shift+1', click: record },
      { id: 'big', label: 'Big', type: 'radio', accelerator: 'Alt+Shift+2', click: record },
      { id: 'off', label: 'Off', enabled: false, accelerator: 'CmdOrCtrl+Shift+Y', click: record },
      { type: 'separator' },
      { id: 'taken', label: 'Taken', accelerator: 'CmdOrCtrl+Shift+U', click: record }
    ] }
  ])
  Menu.setApplicationMenu(menu)
  window.addEventListener('keydown', (event) => { if (event.code === 'KeyU') event.preventDefault() })
  const file = menu.items[0]?.submenu
  return {
    same: Menu.getApplicationMenu() === menu,
    top: menu.items.map((item) => item.label),
    ids: file?.items.filter((item) => item.type !== 'separator').map((item) => item.id),
    found: menu.getMenuItemById('big')?.label,
    missing: menu.getMenuItemById('nothing')
  }
}

const menuState = (): Plain => ({ clicks: [...clicks], box: menu.getMenuItemById('box')?.checked, small: menu.getMenuItemById('small')?.checked, big: menu.getMenuItemById('big')?.checked })

let popupLog: string[] = []
function popup (): void {
  popupLog = []
  const shown = Menu.buildFromTemplate([{ id: 'pick', label: 'Pick this entry', click: () => { popupLog.push('click') } }])
  shown.on('menu-will-show', () => { popupLog.push('will-show') })
  shown.on('menu-will-close', () => { popupLog.push('will-close') })
  shown.popup({ x: 20, y: 60, callback: () => { popupLog.push('closed') } })
}
const popupState = (): string[] => popupLog

// ---- dialog

const boxes: Record<string, unknown> = {}
function ask (key: string, abort: boolean): void {
  const controller = new AbortController()
  void dialog.showMessageBox(main, {
    type: 'question', message: `Question ${key}`, detail: 'Some detail', buttons: ['Yes', 'No', 'Maybe'], cancelId: 1, checkboxLabel: 'Remember it', signal: controller.signal
  }).then((answer) => { boxes[key] = answer })
  if (abort) setTimeout(() => { controller.abort() }, 50)
}
const answered = (key: string): unknown => boxes[key]
const syncBox = (buttons: string[]): number => dialog.showMessageBoxSync({ message: 'Stop here?', buttons, cancelId: 0 })
const otherDialogs = (): Plain => ({
  openSync: thrown(() => dialog.showOpenDialogSync({})),
  trust: thrown(() => dialog.showCertificateTrustDialog({} as never))
})
const errorBox = (): void => { dialog.showErrorBox('It broke', 'The reason') }

// ---- webRequest

async function requests (base: string): Promise<Plain> {
  const hooks: string[] = []
  const errors: string[] = []
  const { webRequest } = session.defaultSession
  const filter = { urls: [`${base}/*`] }
  webRequest.onBeforeRequest(filter, (details, callback) => {
    hooks.push(`before ${details.method} ${details.url.slice(base.length)}`)
    if (details.url.endsWith('/blocked')) callback({ cancel: true })
    else if (details.url.endsWith('/old')) callback({ redirectURL: `${base}/echo` })
    else callback({})
  })
  webRequest.onBeforeSendHeaders(filter, (details, callback) => { callback({ requestHeaders: { ...details.requestHeaders, 'X-From-Hook': 'added' } }) })
  webRequest.onSendHeaders(filter, (details) => { hooks.push(`send ${String(details.requestHeaders['X-From-Hook'])}`) })
  webRequest.onHeadersReceived(filter, (details, callback) => { callback({ responseHeaders: { ...details.responseHeaders, 'X-Added-By-Hook': ['yes'] } }) })
  webRequest.onResponseStarted(filter, (details) => { hooks.push(`started ${String(details.statusCode)}`) })
  webRequest.onCompleted(filter, (details) => { hooks.push(`completed ${String(details.statusCode)}`) })
  webRequest.onErrorOccurred(filter, (details) => { errors.push(details.error) })
  const read = async (path: string, how: typeof fetch): Promise<Plain> => {
    const answer = await how(`${base}${path}`)
    const body = await answer.json() as Plain
    return { status: answer.status, sent: body['x-from-hook'], added: answer.headers.get('x-added-by-hook') }
  }
  const fromMain = await read('/echo', async (url) => await net.fetch(url as string))
  await until(() => hooks.some((line) => line.startsWith('completed')))
  const first = [...hooks]
  const fromPage = await read('/echo', async (url) => await window.fetch(url))
  const redirected = await read('/old', async (url) => await net.fetch(url as string))
  const blocked = await rejected(net.fetch(`${base}/blocked`))
  const pageBlocked = await rejected(window.fetch(`${base}/blocked`))
  webRequest.onBeforeRequest(null)
  webRequest.onBeforeSendHeaders(null)
  webRequest.onSendHeaders(null)
  webRequest.onHeadersReceived(null)
  webRequest.onResponseStarted(null)
  webRequest.onCompleted(null)
  webRequest.onErrorOccurred(null)
  const before = hooks.length
  const after = await read('/echo', async (url) => await net.fetch(url as string))
  return { first, fromMain, fromPage, redirected, blocked, pageBlocked, errors, after, hooksAfterRemoval: hooks.length - before }
}

// ---- cookies

async function cookies (base: string): Promise<Plain> {
  const store = session.defaultSession.cookies
  const changes: string[] = []
  store.on('changed', (_event, cookie, cause, removed) => { changes.push(`${cookie.name} ${cause} ${String(removed)}`) })
  const url = `${base}/`
  const later = Math.floor(Date.now() / 1000) + 3600
  await store.set({ url, name: 'kept', value: 'for an hour', expirationDate: later })
  await store.set({ url, name: 'gone', value: 'soon' })
  await store.set({ url, name: 'taken-out', value: 'x' })
  await store.remove(url, 'taken-out')
  const listed = async (of: Electron.Cookies): Promise<string[]> => (await of.get({ url })).map((cookie) => `${String(cookie.name)}=${cookie.value}`).sort()
  const own = await listed(store)
  const partition = await listed(session.fromPartition('persist:other').cookies)
  const echoed = await (await net.fetch(`${base}/echo`)).json() as Plain
  await net.fetch(`${base}/set-cookie`)
  const afterSet = await listed(store)
  await store.flushStore()
  return { own, partition, sent: String(echoed['cookie']).split('; ').sort(), afterSet, changes }
}
const cookiesAfterRestart = async (base: string): Promise<string[]> => {
  await app.whenReady()
  return (await session.defaultSession.cookies.get({ url: `${base}/` })).map((cookie) => String(cookie.name)).sort()
}

// ---- downloads

async function downloads (base: string): Promise<Plain> {
  const log: Plain[] = []
  const target = join(app.getPath('userData'), 'got.bin')
  let how: 'save' | 'refuse' | 'hand' = 'save'
  session.defaultSession.on('will-download', (event, item, webContents) => {
    const entry: Plain = { url: item.getURL().slice(base.length), name: item.getFilename(), total: item.getTotalBytes(), mime: item.getMimeType(), fromContents: webContents === main.webContents }
    log.push(entry)
    if (how === 'refuse') { event.preventDefault(); return }
    if (how === 'save') item.setSavePath(target)
    item.on('done', (_done, state) => { Object.assign(entry, { state, received: item.getReceivedBytes(), saved: item.getSavePath() === target }) })
  })
  main.webContents.downloadURL(`${base}/file`)
  await until(() => log[0]?.['state'] !== undefined)
  const bytes = await fs.readFile(target)
  how = 'refuse'
  await fs.rm(target)
  session.defaultSession.downloadURL(`${base}/file`)
  await until(() => log.length === 2)
  await new Promise((resolve) => setTimeout(resolve, 500))
  const refusedLeftNothing = await fs.access(target).then(() => false, () => true)
  how = 'hand'
  main.webContents.downloadURL(`${base}/handed`)
  await until(() => log[2]?.['state'] !== undefined)
  return { log, length: bytes.length, first: bytes[0], last: bytes[bytes.length - 1], refusedLeftNothing }
}

// ---- nativeImage

async function images (): Promise<Plain> {
  // 4x2, opaque, BGRA: every pixel its own colour, so a wrong row or column shows.
  const pixels = Buffer.alloc(4 * 2 * 4)
  for (let i = 0; i < 8; i++) pixels.set([i * 30, 255 - i * 30, 128, 255], i * 4)
  const image = nativeImage.createFromBitmap(pixels, { width: 4, height: 2 })
  const png = image.toPNG()
  const read = nativeImage.createFromBuffer(png)
  const path = join(app.getPath('userData'), 'picture.png')
  await fs.writeFile(path, png)
  const size = (of: NativeImage): string => `${String(of.getSize().width)}x${String(of.getSize().height)}`
  const url = image.toDataURL()
  const empty = nativeImage.createEmpty()
  return {
    size: size(image),
    aspect: image.getAspectRatio(),
    signature: png.subarray(0, 8).toString('hex'),
    roundTrip: read.toBitmap().equals(pixels),
    url: url.startsWith('data:image/png;base64,'),
    fromUrl: size(nativeImage.createFromDataURL(url)),
    fromPath: nativeImage.createFromPath(path).toBitmap().equals(pixels),
    missingPath: nativeImage.createFromPath(join(app.getPath('userData'), 'none.png')).isEmpty(),
    resized: size(image.resize({ width: 2 })),
    cropped: [...image.crop({ x: 1, y: 1, width: 2, height: 1 }).toBitmap()],
    jpeg: image.toJPEG(90).subarray(0, 2).toString('hex'),
    empty: { isEmpty: empty.isEmpty(), size: size(empty), png: empty.toPNG().length },
    junk: nativeImage.createFromBuffer(Buffer.from('not a picture')).isEmpty()
  }
}

// ---- quitting

const note = (line: string): void => { localStorage.setItem('quit-log', [...quitLog(), line].join(',')) }
const quitLog = (): string[] => (localStorage.getItem('quit-log') ?? '').split(',').filter((line) => line !== '')

function prepareQuit (): void {
  localStorage.removeItem('quit-log')
  let refuse = true
  app.on('before-quit', (event) => { note(refuse ? 'before-quit refused' : 'before-quit'); if (refuse) event.preventDefault(); refuse = false })
  main.on('close', () => { note('close') })
  main.on('closed', () => { note('closed') })
  app.on('window-all-closed', () => { note('window-all-closed') })
  app.on('will-quit', () => { note('will-quit') })
  app.on('quit', (_event, code) => { note(`quit ${String(code)}`) })
}
// In a task of its own, so the page's answer to the call is not lost to the reload that ends a quit.
const quit = (): void => { setTimeout(() => { app.quit() }, 0) }
const ready = async (): Promise<void> => { await app.whenReady(); await loadedFirst }

;(window as unknown as { el: unknown }).el = {
  start, ready, childWindows, contents, setMenu, menuState, popup, popupState, ask, answered, syncBox, otherDialogs, errorBox,
  requests, cookies, cookiesAfterRestart, downloads, images, prepareQuit, quit, quitLog, appLog: () => appLog
}
