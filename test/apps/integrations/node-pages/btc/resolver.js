// The resolver's NAMES_0_1: it holds no names, so every name answers as one that does not exist, and text that is no name is refused as
// invalid. That is what the tests an install runs through the resolver's own host ask of it.
const NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/

const resolve = async (_context, name) => {
  if (typeof name !== 'string' || name.length > 253 || !NAME.test(name.toLowerCase())) throw Object.assign(new Error('not a name'), { code: 'invalid' })
  return { ownerDefault: null, records: [], provenance: { by: 'Resolver', proven: false } }
}

window.orivonIntegration.provide('NAMES_0_1', { resolve })
