// A name resolver that is a page: it answers the names codes the declaration lists (NAMES_0_1 when it lists none) for the names of a static table that
// records.js sets (name -> { ownerDefault, records, claim }), whatever namespaces the declaration claims. A name not in the table answers no owner default and
// no records, as a name that does not exist does. records.js may also set `fixtureClaim`, the provenance every answer writes, and a name of the table may set its own
// `claim`, which that name's answers write instead: a spec sets one that claims to be proven, to see what the browser tells a site of it. NAMES_0_2 also defines setRecord: this resolver refuses an argument the module's vectors call
// invalid and declines every other change; with `fixtureAcceptsAnyChange` it declines every change and refuses none, so it fails the tests an install runs. A name that starts with `slow-` waits `window.fixtureDelayMs` first (records.js sets it; none by default) and,
// when records.js sets `fixtureHold`, until the spec calls `window.releaseSlow()` with the host seam's `call`. With `fixtureSerial` the resolver answers one
// call at a time, in the order the calls arrived; `fixtureAtOnce` is the number of calls it tells the browser it answers at once. The names asked, in the order they arrived, and the keys of the context each call was handed are kept,
// for a spec to read with the same seam. NAMES_PAY_0_1 defines payTo: the account a name is paid to on a coin comes from `fixtureAccounts` (name -> { coin type -> text }),
// null for a name or a coin the table lacks, and the text is written as the table has it, whatever form that is. The (name, coin type) pairs it was asked are kept, and so are
// the keys of the context of each payTo call. A spec replaces the table while the page runs with `window.setFixtureAccounts(next)`; a payTo of a `slow-` name waits as a
// `resolve` of one does, and `window.holdSlow()` closes the gate again after a `releaseSlow()`, so one call can be let through and the next held.
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/

const table = window.fixtureRecords ?? {}
const codes = window.fixtureCodes ?? ['NAMES_0_1']
const claim = window.fixtureClaim ?? { by: 'Fixture names', proven: false }
let accounts = window.fixtureAccounts ?? {}
/** Replaces the accounts table, whole: what `payTo` answers from the next call on. */
window.setFixtureAccounts = (next) => { accounts = next ?? {}; return true }
const ADDRESS = /^(ipfs:\/\/[a-z2-7]{40,}|ipns:\/\/[a-z0-9]{30,}|bzz:\/\/[0-9a-f]{64})$/
/** What the resolver was asked, for a spec to read with the host seam's `call`. */
const asked = []
window.askedNames = () => asked
/** The name and the sorted keys of the context of each call, in the order the calls arrived. */
const contexts = []
window.askedContexts = () => contexts
/** What the call `fixtureReads` names came back with for each `resolve`, in the order the calls arrived: `{ name, value }` or `{ name, error }`. */
const reads = []
window.askedReads = () => reads
/** The name and coin type of each payTo call, in the order the calls arrived. */
const payments = []
window.askedPayments = () => payments
const delayMs = window.fixtureDelayMs ?? 0
/** Open from the start unless a spec holds the slow names. */
let release = () => {}
let held = false
let gate = Promise.resolve()
const hold = () => {
  held = true
  gate = new Promise((open) => { release = () => { held = false; open() } })
}
if (window.fixtureHold === true) hold()
window.releaseSlow = () => { release(); return true }
/** Closes the gate of the slow names again once it is open: a call that arrives from now on waits for the next `releaseSlow`. */
window.holdSlow = () => { if (!held) hold(); return true }
/** The end of the call that is being answered, for a resolver that answers one at a time. */
let turn = Promise.resolve()

const refuse = (code, message) => Object.assign(new Error(message), { code })

const isName = (name) => typeof name === 'string' && name.length <= 253 && NAME.test(name.toLowerCase())

/** The call a spec asked every `resolve` to make inside it (`window.fixtureReads`), made through the handle the chain's own parties give, and what came back kept. */
const readInside = async (context, lowered) => {
  const wanted = window.fixtureReads
  if (wanted === undefined) return
  try {
    const handle = await context.use(wanted.code)
    if (handle === null) throw Object.assign(new Error('no handle'), { code: 'no-handle' })
    reads.push({ name: lowered, value: await handle[wanted.fn](...(wanted.args ?? [])) })
  } catch (error) {
    reads.push({ name: lowered, error: error?.code ?? String(error) })
  }
}

const resolve = async (context, name) => {
  if (!isName(name)) throw refuse('invalid', 'not a name')
  const lowered = name.toLowerCase()
  asked.push(lowered)
  contexts.push({ name: lowered, keys: Object.keys(context).sort() })
  await readInside(context, lowered)
  if (window.fixtureSerial !== true) return await answer(lowered)
  const mine = turn.then(async () => await answer(lowered))
  turn = mine.catch(() => {})
  return await mine
}

/** A name that starts with `slow-` waits for its delay and the gate; any other name does not wait. */
const waitIfSlow = async (lowered) => {
  if (!lowered.startsWith('slow-')) return
  if (delayMs > 0) await new Promise((resolve) => { setTimeout(resolve, delayMs) })
  await gate
}

const answer = async (lowered) => {
  await waitIfSlow(lowered)
  const found = table[lowered]
  return {
    ownerDefault: found?.ownerDefault ?? null,
    records: found?.records ?? [],
    provenance: { ...(found?.claim ?? claim) }
  }
}

const setRecord = (_context, name, recordType, value) => {
  if (window.fixtureAcceptsAnyChange === true) return { status: 'declined' }
  if (!isName(name) || recordType !== 'contenthash' || typeof value !== 'string' || !ADDRESS.test(value)) throw refuse('invalid', 'not a change')
  throw refuse('unavailable', 'this resolver changes no name')
}

const payTo = async (context, name, coinType) => {
  if (!isName(name) || !Number.isInteger(coinType)) throw refuse('invalid', 'not a name or a coin')
  const lowered = name.toLowerCase()
  payments.push({ name: lowered, coinType })
  contexts.push({ name: lowered, keys: Object.keys(context).sort() })
  await waitIfSlow(lowered)
  const account = Object.hasOwn(accounts, lowered) && Object.hasOwn(accounts[lowered], String(coinType)) ? accounts[lowered][String(coinType)] : null
  return { recipient: account, provenance: { ...claim } }
}

const functionsOf = (code) => code === 'NAMES_0_2' ? { resolve, setRecord } : code === 'NAMES_PAY_0_1' ? { payTo } : { resolve }
for (const code of codes) window.orivonIntegration.provide(code, functionsOf(code), window.fixtureAtOnce === undefined ? undefined : { atOnce: window.fixtureAtOnce })
