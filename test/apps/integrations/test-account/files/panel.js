// The fixture Account's panel: it says what it was asked, from the context the sheet gives it.
const bridge = window.orivonPanel
if (bridge !== undefined) {
  bridge.context().then((context) => {
    document.getElementById('operation').textContent = `${context.facts.headline} (${context.code})`
  }).catch(() => {})
}
