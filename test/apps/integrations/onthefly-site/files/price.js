// The site's own bitcoin price feed, as a page: it answers BTC_PRICE_0_1 with a fixed figure and the time it was asked. It is never
// added to the browser; the person lets it run for this site alone, and it ends with the site's last page.
const started = Date.now()
const store = (() => { try { return window.localStorage } catch { return null } })()
if (store !== null) {
  // What a site's own code remembers while it runs: the spec reads it back after Delete or Clear data to see that nothing survived.
  store.setItem('seen', store.getItem('seen') || String(started))
}

window.feedState = () => ({ started, remembered: store === null ? null : store.getItem('seen') })

window.orivonIntegration.provide('BTC_PRICE_0_1', {
  price: async (_context, fiat) => ({ price: fiat === 'EUR' ? '60000.00' : '65000.00', at: Date.now(), sources: 2 })
})
