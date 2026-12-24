// The main process of the Electron app e2e-app-electron-real-window.test.ts serves: a button of its first window makes
// a second one, as an app's "pop out" button does.

import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron'

void app.whenReady().then(async () => {
  const main = new BrowserWindow({ width: 600, height: 400 })
  await main.loadFile('index.html')

  const log: string[] = []
  let second: BrowserWindow | undefined
  let keep = false
  ipcMain.handle('ping', (event, text: string) => {
    log.push(`ping ${text} from window ${String(BrowserWindow.fromWebContents(event.sender)?.id)}`)
    event.sender.send('push', `pushed ${text}`)
    return `main heard ${text}`
  })

  const open = (): void => {
    const made = new BrowserWindow({ width: 500, height: 360 })
    second = made
    made.on('close', (event) => {
      log.push('close')
      if (keep) event.preventDefault()
    })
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
    keep: () => { keep = true },
    menu: () => {
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'File', submenu: [{ label: 'Stamp', accelerator: 'CmdOrCtrl+J', click: (_item, window) => { log.push(`stamp from window ${String(window?.id)}`) } }] }]))
    },
    popup: () => { Menu.buildFromTemplate([{ label: 'Popped', click: (_item, window) => { log.push(`popped from window ${String(window?.id)}`) } }]).popup({ window: second as BrowserWindow, x: 20, y: 60 }) },
    box: () => { void dialog.showMessageBox(second as BrowserWindow, { message: 'Sure?', buttons: ['Yes', 'No'] }).then(({ response }) => { log.push(`box ${String(response)}`) }) },
    picture: async () => (await (second as BrowserWindow).webContents.capturePage()).getSize(),
    release: () => { keep = false },
    show: () => { second?.show() },
    resize: () => { second?.setSize(600, 420) },
    state: () => ({ visible: second?.isVisible() === true, destroyed: second?.isDestroyed() !== false, size: second?.isDestroyed() === false ? second.getSize() : [] })
  }
})
