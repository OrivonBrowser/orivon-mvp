// A page that sends a series of Ethereum transactions through ETH_0_1 and prints what each call answers. It asks for the `series` group each time a button
// is pressed, so a grant the person gave, kept or took back is the one the next press meets. The id of the last series is kept in the page's own storage,
// so the page that is opened again after its tab closed reads the series it began.

const CODE = 'ETH_0_1'
const KEPT_ID = 'series-site.last-id'

const byId = (id) => document.getElementById(id)

/** Bytes cross the page as hexadecimal text and reach the call as bytes. */
function bytes (hex) {
  const digits = String(hex).replace(/^0x/i, '')
  return Uint8Array.from(digits.match(/../g) ?? [], (pair) => parseInt(pair, 16))
}

/** @param {{ steps?: Array<Record<string, unknown>> }} series @returns {object} the series with each field that holds bytes as bytes */
function revive (series) {
  return {
    ...series,
    steps: (series.steps ?? []).map((step) => ({
      ...step,
      ...(typeof step.data === 'string' ? { data: bytes(step.data) } : {}),
      ...(Array.isArray(step.checks) ? { checks: step.checks.map((check) => ({ ...check, data: bytes(check.data), result: bytes(check.result) })) } : {})
    }))
  }
}

/** Adds what a call came to to the list: the answer, or the code of the error it was refused with. */
function print (kind, outcome) {
  const item = document.createElement('li')
  item.dataset.kind = kind
  item.dataset.ok = String(outcome.ok)
  item.textContent = JSON.stringify(outcome)
  byId('answers').append(item)
}

async function call (kind, fn, args) {
  try {
    const handle = await window.orivon.use(CODE, { groups: ['series'] })
    if (handle === null) throw Object.assign(new Error('no handle'), { code: 'denied' })
    print(kind, { ok: true, value: await handle[fn](...args) })
  } catch (error) {
    print(kind, { ok: false, code: error?.code ?? String(error) })
  }
}

try {
  byId('series-id').value = localStorage.getItem(KEPT_ID) ?? ''
} catch {}

byId('send').addEventListener('click', async () => {
  const series = revive(JSON.parse(byId('series').value))
  await call('send', 'sendSeries', [series])
  const answered = byId('answers').lastElementChild
  const value = JSON.parse(answered?.textContent ?? '{}')
  if (value.ok === true && typeof value.value?.id === 'string') {
    byId('series-id').value = value.value.id
    try { localStorage.setItem(KEPT_ID, value.value.id) } catch {}
  }
})
byId('status').addEventListener('click', async () => { await call('status', 'seriesStatus', [byId('series-id').value]) })
byId('cancel').addEventListener('click', async () => { await call('cancel', 'seriesCancel', [byId('series-id').value]) })
