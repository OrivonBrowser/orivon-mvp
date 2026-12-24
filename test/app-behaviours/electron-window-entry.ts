// The main process of the Electron app e2e-app-electron-real-window.test.ts serves: a button of its first window makes
// a second one, as an app's "pop out" button does.

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron'

void app.whenReady().then(async () => {
  const main = new BrowserWindow({ width: 600, height: 400 })
  await main.loadFile('index.html')

  const log: string[] = []
  let second: BrowserWindow | undefined
  let keep: 'no' | 'prevent' | 'hide' = 'no'
  /** The next window is made with no `close` listener. */
  let bare = false
  ipcMain.handle('ping', (event, text: string) => {
    log.push(`ping ${text} from window ${String(BrowserWindow.fromWebContents(event.sender)?.id)}`)
    event.sender.send('push', `pushed ${text}`)
    return `main heard ${text}`
  })

  const open = (): void => {
    const made = new BrowserWindow({ width: 500, height: 360 })
    second = made
    if (!bare) {
      made.on('close', (event) => {
        log.push('close')
        if (keep !== 'no') event.preventDefault()
        if (keep === 'hide') made.hide()
      })
    }
    made.on('closed', () => { log.push('closed') })
    made.webContents.on('did-finish-load', () => { log.push('finished') })
    made.webContents.on('did-navigate', () => { log.push('navigated') })
    void made.loadFile('child.html')
  }
  const button = document.createElement('button')
  button.id = 'open'
  button.textContent = 'Open a window'
  button.addEventListener('click', open)
  document.body.appendChild(button)

  ;(window as unknown as { el: unknown }).el = {
    log: () => [...log],
    keep: () => { keep = 'prevent' },
    hides: () => { keep = 'hide' },
    bare: () => { bare = true },
    destroy: () => { second?.destroy() },
    menu: () => {
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'File', submenu: [{ label: 'Stamp', accelerator: 'CmdOrCtrl+J', click: (_item, window) => { log.push(`stamp from window ${String(window?.id)}`) } }] }]))
    },
    popup: () => { Menu.buildFromTemplate([{ label: 'Popped', click: (_item, window) => { log.push(`popped from window ${String(window?.id)}`) } }]).popup({ window: second as BrowserWindow, x: 20, y: 60 }) },
    box: () => { void dialog.showMessageBox(second as BrowserWindow, { message: 'Sure?', buttons: ['Yes', 'No'] }).then(({ response }) => { log.push(`box ${String(response)}`) }) },
    picture: async () => (await (second as BrowserWindow).webContents.capturePage()).getSize(),
    release: () => { keep = 'no' },
    show: () => { second?.show() },
    resize: () => { second?.setSize(600, 420) },
    state: () => ({ visible: second?.isDestroyed() === false && second.isVisible(), destroyed: second?.isDestroyed() !== false, size: second?.isDestroyed() === false ? second.getSize() : [] })
  }
})
