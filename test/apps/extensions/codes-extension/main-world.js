// A MAIN-world content script on every page: calls window.orivon.use as extension code and reports the outcome in the page's dataset.
(function () {
  function outcomeOf (error) { return error && typeof error === 'object' && typeof error.code === 'string' ? error.code : String(error) }
  function report (name, outcome) { document.documentElement.setAttribute('data-codes-' + name, outcome) }
  window.addEventListener('DOMContentLoaded', async function () {
    try {
      await window.orivon.use('ETH_NET_0_1_READONLY')
      report('main-world', 'allowed')
    } catch (error) {
      report('main-world', outcomeOf(error))
    }
  })
})()
