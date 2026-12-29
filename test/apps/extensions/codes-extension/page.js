// Runs when the test calls window.__run(): what this extension page is handed by window.orivon.use, reported as plain data.
(function () {
  function codeOf (error) { return error && typeof error === 'object' && typeof error.code === 'string' ? error.code : String(error) }
  function namesOf (handle) { return handle === null ? null : Object.keys(handle).filter(function (name) { return name !== 'code' }).sort() }
  async function attempt (fn) {
    try { return { ok: true, value: await fn() } } catch (error) { return { ok: false, code: codeOf(error) } }
  }
  window.__run = async function () {
    const report = { keys: Object.keys(window.orivon).sort(), frozen: Object.isFrozen(window.orivon) }
    const requested = await window.orivon.use('ETH_NET_0_1_READONLY')
    report.requested = namesOf(requested)
    report.chainId = await attempt(function () { return requested.chainId() })
    report.send = typeof requested.sendRawTransaction
    report.notRequested = await attempt(function () { return window.orivon.use('ETH_NET_0_1') })
    report.notRequestedNull = report.notRequested.ok && report.notRequested.value === null
    const several = await window.orivon.use(['ETH_NET_0_1_READONLY', 'WEB3_SCORE_0_1'])
    report.several = several.map(namesOf)
    report.invalid = await attempt(function () { return window.orivon.use('not-a-code') })
    report.replace = await attempt(function () { 'use strict'; window.orivon = {}; return 'replaced' })
    report.mutate = await attempt(function () { 'use strict'; window.orivon.use = function () {}; return 'mutated' })
    report.worker = await chrome.runtime.sendMessage({ cmd: 'orivon-in-worker' })
    return report
  }
})()
