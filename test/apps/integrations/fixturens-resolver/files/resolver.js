// A name resolver that is a page: it answers the names codes the declaration lists (NAMES_0_1 when it lists none) for the names of a static table that
// records.js sets (name -> { ownerDefault, records }), whatever namespaces the declaration claims. A name not in the table answers no owner default and
// no records, as a name that does not exist does. records.js may also set `fixtureClaim`, the provenance every answer writes: a spec sets one that claims
// to be proven, to see what the browser tells a site of it. NAMES_0_2 also defines setRecord: this resolver refuses an argument the module's vectors call
// invalid and declines every other change.
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/

const table = window.fixtureRecords ?? {}
const codes = window.fixtureCodes ?? ['NAMES_0_1']
const claim = window.fixtureClaim ?? { by: 'Fixture names', proven: false }
const ADDRESS = /^(ipfs:\/\/[a-z2-7]{40,}|ipns:\/\/[a-z0-9]{30,}|bzz:\/\/[0-9a-f]{64})$/
/** What the resolver was asked, for a spec to read with the host seam's `call`. */
const asked = []
window.askedNames = () => asked

const refuse = (code, message) => Object.assign(new Error(message), { code })

const isName = (name) => typeof name === 'string' && name.length <= 253 && NAME.test(name.toLowerCase())

const resolve = (_context, name) => {
  if (!isName(name)) throw refuse('invalid', 'not a name')
  const lowered = name.toLowerCase()
  asked.push(lowered)
  const found = table[lowered]
  return {
    ownerDefault: found?.ownerDefault ?? null,
    records: found?.records ?? [],
    provenance: { ...claim }
  }
}

const setRecord = (_context, name, recordType, value) => {
  if (!isName(name) || recordType !== 'contenthash' || typeof value !== 'string' || !ADDRESS.test(value)) throw refuse('invalid', 'not a change')
  throw refuse('unavailable', 'this resolver changes no name')
}

for (const code of codes) window.orivonIntegration.provide(code, code === 'NAMES_0_2' ? { resolve, setRecord } : { resolve })
