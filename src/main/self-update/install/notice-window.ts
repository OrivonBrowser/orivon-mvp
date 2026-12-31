// The window that says an update is being installed, at a start that does so before the browser is loaded: nothing
// else would be on the screen for as long as the installer takes. A page of text with no script, no preload and no
// request, in a window the person cannot close. Imported only by a start that shows it.

const page = (version: string): string => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Orivon</title>
<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;font:15px system-ui,sans-serif;text-align:center;padding:0 24px;box-sizing:border-box">
<p>Updating Orivon to ${version.replace(/[^0-9A-Za-z.-]/g, '')}. It opens by itself when this is done.</p>`

export async function showUpdatingWindow (version: string): Promise<void> {
  const { app, BrowserWindow } = await import('electron')
  // Nothing may end the process before the installer is started.
  app.on('window-all-closed', () => {})
  const window = new BrowserWindow({
    width: 440,
    height: 160,
    title: 'Orivon',
    show: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    closable: false,
    webPreferences: { sandbox: true, javascript: false, nodeIntegration: false, contextIsolation: true }
  })
  window.setMenu(null)
  await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page(version))}`)
  if (process.env['ORIVON_WINDOW_NO_FOCUS'] === '1') window.showInactive()
  else window.show()
}
