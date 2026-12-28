// Keeps every link the browser sends this page, and what each press of a button was answered, for a spec to read. The two buttons are
// the page's own calls (`orivon.app` refuses a call that is not made by the page's own script): asking to be the default for the
// scheme, and asking whether it is.
var SCHEME = '__SCHEME__'
window.__links = []
window.__answers = []
if (window.orivon !== undefined && window.orivon.app !== undefined) {
  var app = window.orivon.app
  var kept = function (label) { return function (answer) { window.__answers.push(label + ':' + answer) } }
  var refused = function (label) { return function (error) { window.__answers.push(label + ':error:' + error.code) } }
  app.onOpenUrl(function (url) { window.__links.push(url) })
  document.getElementById('ask').onclick = function () { app.requestSchemeHandler(SCHEME).then(kept('ask'), refused('ask')) }
  document.getElementById('is').onclick = function () { app.isSchemeHandler(SCHEME).then(kept('is'), refused('is')) }
}
