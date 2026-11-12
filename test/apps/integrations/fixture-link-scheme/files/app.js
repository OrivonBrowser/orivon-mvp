// Keeps every link the browser sends this page, for a spec to read.
window.__links = []
if (window.orivon !== undefined && window.orivon.app !== undefined) {
  window.orivon.app.onOpenUrl(function (url) { window.__links.push(url) })
}
