// A page that answers the standard the site defines, with a fixed figure, so a spec can tell a call that reached it from one that did not.
// A site may make it call `provide` only after a pause, as a document that sets itself up before it answers does.
const provide = () => window.orivonIntegration.provide('__CODE__', {
  price: async (_context, name) => ({ usd: name === 'first-item' ? '12.50' : '1.00', at: Date.now() })
})
const pause = __DELAY__
if (pause > 0) setTimeout(provide, pause)
else provide()
