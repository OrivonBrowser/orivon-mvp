// The main process of the Electron app e2e-app-electron-desktop-permissions.test.ts serves: what an app that changes
// nothing does with notifications, the clipboard, its badge and progress bar, and the developer tools.

import { app, BrowserWindow, clipboard, Menu, Notification } from 'electron'

type Plain = Record<string, unknown>

let main: BrowserWindow
const events: string[] = []
const answers: Record<string, unknown> = {}

const failure = (error: unknown): string => `${(error as Error).name}: ${(error as Error).message}`

/** A button of the page, so what `run` does follows a real click. */
function button (id: string, run: () => unknown): void {
  const element = document.createElement('button')
  element.id = id
  element.textContent = id
  element.addEventListener('click', () => { void (async () => { try { answers[id] = await run() } catch (error) { answers[id] = failure(error) } })() })
  document.body.appendChild(element)
}

/** Every read of the clipboard, as the app gets it: the synchronous ones at once, the others once they answer. */
async function readAll (): Promise<Plain> {
  const board: any = clipboard // Electron's own types leave out some of these members
  const atOnce = (run: () => unknown): unknown => { try { return run() } catch (error) { return failure(error) } }
  const html = atOnce(() => board.readHTML())
  const image = atOnce(() => { const size = board.readImage().getSize(); return `${String(size.width)}x${String(size.height)}` })
  const formats = atOnce(() => board.availableFormats().sort())
  const items = await board.read().then((list: any) => list.flatMap((item: any) => [...item.types]).sort(), failure)
  return { text: await board.readText(), html, image, formats, items, has: await board.has('text/html') }
}

void app.whenReady().then(async () => {
  main = new BrowserWindow({ width: 400, height: 300 })
  await main.loadFile('index.html')
  button('text', async () => await clipboard.readText())
  button('open', () => { main.webContents.openDevTools(); return 'called' })
  button('toggle', () => { main.webContents.toggleDevTools(); return 'called' })
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Look', submenu: [{ role: 'toggleDevTools' }] }]))
  const atFocus: string[] = []
  // An app that looks for a link in the clipboard each time its window comes forward.
  main.on('focus', () => { void Promise.resolve(clipboard.readText()).then((text) => { atFocus.push(text) }) })
  ;(window as unknown as { el: unknown }).el = {
    atFocus: () => atFocus,
    notify: (title: string, buttons: string[] = []) => {
      const note = new Notification({ title, body: 'from the app', actions: buttons.map((text) => ({ type: 'button' as const, text })) })
      note.on('click', () => { events.push(`click:${title}`) })
      note.on('show', () => { events.push(`show:${title}`) })
      note.on('close', () => { events.push(`close:${title}`) })
      note.on('failed', () => { events.push(`failed:${title}`) })
      note.show()
    },
    events: () => events,
    supported: () => Notification.isSupported(),
    answer: (id: string) => answers[id],
    readText: async () => await clipboard.readText(),
    readAll,
    mark: () => ({ badge: app.setBadgeCount(3), progress: main.setProgressBar(0.5) === undefined, count: app.getBadgeCount() }),
    unmark: () => { app.setBadgeCount(0); main.setProgressBar(-1) },
    busy: () => { main.setProgressBar(2) }
  }
})
