// The smallest Electron app: one window showing one page. Its start is the machine's own share of Orivon's, so
// Orivon's is judged against it (scripts/qa/start-budget.mjs). It reports the moment its window showed on the wall
// clock and the creation time the system gave this process, the base of Orivon's `[orivon][startup]` record.
const { app, BrowserWindow } = require('electron')
const { join } = require('node:path')

app.on('window-all-closed', () => app.quit())
app.whenReady().then(async () => {
  const window = new BrowserWindow({ width: 1200, height: 800, show: false })
  window.once('ready-to-show', () => {
    window.showInactive()
    console.log(`[orivon][bare] ${JSON.stringify({ createdAt: process.getCreationTime(), shownAt: Date.now() })}`)
  })
  await window.loadFile(join(__dirname, 'index.html'))
})
