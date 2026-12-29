import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../contracts/index.js'
import { validateModule } from '../validate-module.js'
import { HEX_64, keyedModuleJson, moduleJson, sharingModuleJson } from './module-fixture.js'

type Json = Record<string, any>

function refusal (mutate: (module: Json) => void, base: () => Json = moduleJson): readonly string[] {
  const module = base()
  mutate(module)
  const result = validateModule(module)
  expect(result.ok).toBe(false)
  return result.ok ? [] : result.errors
}

function expectRefusedWith (mutate: (module: Json) => void, fragment: string, base: () => Json = moduleJson): void {
  const errors = refusal(mutate, base)
  expect(errors.join('\n')).toContain(fragment)
}

const wasmDecoder = (): Json => ({
  kind: 'wasm',
  file: 'decoders/send.wasm',
  sha256: HEX_64,
  export: 'decode',
  vectors: [{ payload: '0a0b', facts: '25 USDC to 0x12..ab' }]
})

describe('validateModule: what it accepts', () => {
  it('accepts a complete module and hands it back', () => {
    const result = validateModule(moduleJson())
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.module.code).toBe('BTC_NET_0_1')
  })

  it('accepts a keyed module whose browser-only group names no provider argument', () => {
    expect(validateModule(keyedModuleJson()).ok).toBe(true)
  })

  it('accepts a builtin decoder and a wasm decoder with a hash and vectors', () => {
    const builtin = moduleJson()
    builtin.decoder = { kind: 'builtin', id: 'bitcoin-send' }
    expect(validateModule(builtin).ok).toBe(true)
    const wasm = moduleJson()
    wasm.decoder = wasmDecoder()
    expect(validateModule(wasm).ok).toBe(true)
  })

  it('accepts a core-answered module with a builtin decoder', () => {
    const module = moduleJson()
    module.coreAnswered = true
    module.decoder = { kind: 'builtin', id: 'bitcoin-send' }
    expect(validateModule(module).ok).toBe(true)
  })

  it.each([null, undefined, 5, 'text', [], true])('refuses %j as a module', (value) => {
    expect(validateModule(value).ok).toBe(false)
  })
})

describe('validateModule: the head', () => {
  it('refuses another format', () => {
    expectRefusedWith((m) => { m.format = 'orivon-standard/2' }, 'format')
  })

  it('refuses a code that does not parse, one with a profile, and a missing one', () => {
    expectRefusedWith((m) => { m.code = 'BTC_01' }, 'code')
    expectRefusedWith((m) => { m.code = 'BTC_NET_0_1_READONLY' }, 'code')
    expectRefusedWith((m) => { delete m.code }, 'code')
  })

  it('refuses an unknown kind', () => {
    expectRefusedWith((m) => { m.kind = 'wallet' }, 'kind')
  })

  it('refuses an unknown field at the top, in a group and in a function', () => {
    expectRefusedWith((m) => { m.extra = 1 }, 'extra')
    expectRefusedWith((m) => { m.groups.read.extra = 1 }, 'extra')
    expectRefusedWith((m) => { m.functions.getBlockHeight.extra = 1 }, 'extra')
  })

  it('refuses text that is empty, too long or holds a control character', () => {
    expectRefusedWith((m) => { m.title = '' }, 'title')
    expectRefusedWith((m) => { m.title = 'x'.repeat(200) }, 'title')
    expectRefusedWith((m) => { m.waitWords = 'a\nb' }, 'waitWords')
    expectRefusedWith((m) => { m.description = 5 }, 'description')
  })

  it.each([
    ['a bidi override', '\u202e'],
    ['a bidi isolate', '\u2066'],
    ['a zero-width space', '\u200b'],
    ['a byte order mark', '\ufeff'],
    ['a line separator', '\u2028']
  ])('refuses text holding %s in every field a prompt shows', (_name, character) => {
    expectRefusedWith((m) => { m.groups.read.words = `Read${character} balances` }, 'words')
    expectRefusedWith((m) => { m.groups.read.learns = `the${character} addresses` }, 'learns')
    expectRefusedWith((m) => { m.groups.read.privacy = `the${character} addresses` }, 'privacy')
    expectRefusedWith((m) => { m.title = `Bit${character}coin` }, 'title')
    expectRefusedWith((m) => { m.waitWords = `Asking${character} a node` }, 'waitWords')
    expectRefusedWith((m) => { m.description = `Read${character} the chain` }, 'description')
  })

  it('refuses a flag that is not the literal true', () => {
    expectRefusedWith((m) => { m.browserOnly = false }, 'browserOnly')
    expectRefusedWith((m) => { m.coreAnswered = 'yes' }, 'coreAnswered')
    expectRefusedWith((m) => { m.groups.read.browserOnly = 1 }, 'browserOnly')
  })
})

describe('validateModule: the group that shares resources', () => {
  it('accepts the group share in the resource-sharing section of a network node, browser-only', () => {
    expect(validateModule(sharingModuleJson()).ok).toBe(true)
  })

  it('accepts it in a module that is browser-only as a whole', () => {
    const module = sharingModuleJson()
    delete module.groups.share.browserOnly
    module.browserOnly = true
    module.groups = { share: module.groups.share }
    module.functions = { setSharing: module.functions.setSharing }
    module.behaviour = { text: 'setSharing turns sharing on or off.', vectors: [] }
    expect(validateModule(module).ok).toBe(true)
  })

  it('refuses a group of the resource-sharing section that is not browser-only: a site never asks for it', () => {
    expectRefusedWith((m) => { delete m.groups.share.browserOnly }, 'groups.share.browserOnly', sharingModuleJson)
  })

  it('refuses the group share in any other section, and any other group in the resource-sharing section', () => {
    expectRefusedWith((m) => { m.groups.share.section = 'read' }, 'groups.share.section', sharingModuleJson)
    expectRefusedWith((m) => { m.groups.broadcast.section = 'resource-sharing'; m.groups.broadcast.browserOnly = true }, 'groups.broadcast.section', sharingModuleJson)
  })

  it('refuses it in a module of another kind', () => {
    expectRefusedWith((m) => { m.kind = 'crypto' }, 'only a module of kind "network-node"', sharingModuleJson)
  })
})

describe('validateModule: function names', () => {
  const RESERVED = ['then', 'catch', 'finally', 'constructor', 'prototype', 'toString', 'valueOf', 'toJSON', 'code']
  for (const name of RESERVED) {
    it(`refuses the reserved name ${name}`, () => {
      expectRefusedWith((m) => { m.functions[name] = m.functions.getBlockHeight }, name)
    })
  }

  it.each(['__proto__', 'Upper', 'has space', 'a-b', '1abc', '', 'a'.repeat(65), 'snake_case'])('refuses the malformed name %j', (name) => {
    expectRefusedWith((m) => { Object.defineProperty(m.functions, name, { value: m.functions.getBlockHeight, enumerable: true }) }, 'function name')
  })

  it('refuses a reserved argument name and a reserved field name', () => {
    expectRefusedWith((m) => { m.functions.getUTXOs.args[0].name = 'constructor' }, 'argument name')
    expectRefusedWith((m) => { m.functions.getUTXOs.result.items.fields.then = { kind: 'boolean' } }, 'field name')
  })

  it('accepts an optional trailing argument and refuses a required one after it', () => {
    const accepted = moduleJson()
    accepted.functions.getUTXOs.args.push({ name: 'limit', type: { kind: 'integer', min: 0, max: 100 }, optional: true })
    expect(validateModule(accepted).ok).toBe(true)
    expectRefusedWith((m) => {
      m.functions.getUTXOs.args[0].optional = true
      m.functions.getUTXOs.args.push({ name: 'limit', type: { kind: 'integer', min: 0, max: 100 } })
    }, 'cannot follow an optional')
    expectRefusedWith((m) => { m.functions.getUTXOs.args[0].optional = false }, 'optional')
  })

  it('refuses a keyedBy argument that is optional', () => {
    expectRefusedWith((m) => { m.functions.resolve.args[0].optional = true }, 'namespace', keyedModuleJson)
  })

  it('refuses a duplicate argument name and more than 8 arguments', () => {
    expectRefusedWith((m) => { m.functions.getUTXOs.args.push({ name: 'script', type: { kind: 'boolean' } }) }, 'script')
    expectRefusedWith((m) => {
      m.functions.getUTXOs.args = Array.from({ length: 9 }, (_, i) => ({ name: `arg${i}`, type: { kind: 'boolean' } }))
    }, 'arguments')
  })
})

describe('validateModule: bounded types', () => {
  it('refuses a string, bytes or array with no bound', () => {
    expectRefusedWith((m) => { m.functions.broadcastTransaction.result = { kind: 'string' } }, 'maxLength')
    expectRefusedWith((m) => { m.functions.broadcastTransaction.args[0].type = { kind: 'bytes' } }, 'maxBytes')
    expectRefusedWith((m) => { m.functions.getUTXOs.result.maxItems = undefined }, 'maxItems')
  })

  it('refuses a bound that is not a whole number or is past what one result may carry', () => {
    expectRefusedWith((m) => { m.functions.broadcastTransaction.result = { kind: 'string', maxLength: Infinity } }, 'maxLength')
    expectRefusedWith((m) => { m.functions.broadcastTransaction.result = { kind: 'string', maxLength: 1.5 } }, 'maxLength')
    expectRefusedWith((m) => { m.functions.broadcastTransaction.result = { kind: 'string', maxLength: 0 } }, 'maxLength')
    expectRefusedWith((m) => { m.functions.broadcastTransaction.args[0].type = { kind: 'bytes', maxBytes: USE_LIMITS.resultBytes + 1 } }, 'maxBytes')
    expectRefusedWith((m) => { m.functions.getUTXOs.result.maxItems = 1_000_000 }, 'maxItems')
  })

  describe('the quantity format of a string', () => {
    const quantity = (extra: Json = {}): Json => ({ kind: 'string', maxLength: 66, format: 'quantity', ...extra })

    it('is accepted on a string, in an argument, a result, a field, a list and a nullable', () => {
      const module = moduleJson()
      module.functions.broadcastTransaction.result = quantity()
      module.functions.getUTXOs.args[0].type = quantity()
      module.functions.getBlockHeight.result = { kind: 'object', fields: { fee: quantity(), tips: { kind: 'array', maxItems: 4, items: { kind: 'nullable', of: quantity({ maxLength: 18 }) } } } }
      expect(validateModule(module).ok).toBe(true)
    })

    it('is a key of a string and of no other kind', () => {
      for (const type of [{ kind: 'bytes', maxBytes: 4 }, { kind: 'integer', min: 0, max: 4 }, { kind: 'boolean' }, { kind: 'enum', values: ['a'] }, { kind: 'number' }]) {
        expectRefusedWith((m) => { m.functions.getBlockHeight.result = { ...type, format: 'quantity' } }, 'unknown field "format"')
      }
    })

    it.each([['hex'], ['Quantity'], [''], [1], [true], [null], [['quantity']], [{ kind: 'quantity' }]])('refuses the format %j', (format) => {
      expectRefusedWith((m) => { m.functions.getBlockHeight.result = quantity({ format }) }, 'format: must be one of quantity')
    })

    it.each([[1], [2], [67], [4096]])('refuses a bound of %j, which no quantity can fit or ever fills', (maxLength) => {
      expectRefusedWith((m) => { m.functions.getBlockHeight.result = quantity({ maxLength }) }, 'a quantity is 3 to 66 characters')
    })

    it('accepts the bounds that fit a quantity, 3 and 66', () => {
      for (const maxLength of [3, 66]) {
        const module = moduleJson()
        module.functions.getBlockHeight.result = quantity({ maxLength })
        expect(validateModule(module).ok, String(maxLength)).toBe(true)
      }
    })

    it('still asks the string for its own bound', () => {
      expectRefusedWith((m) => { m.functions.getBlockHeight.result = { kind: 'string', format: 'quantity' } }, 'maxLength')
    })
  })

  it('refuses an integer without both limits, and an unknown kind', () => {
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = { kind: 'integer', min: 0 } }, 'integer')
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = { kind: 'integer', min: 5, max: 1 } }, 'integer')
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = { kind: 'any' } }, 'type kind')
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = 'string' }, 'not a type')
  })

  const nest = (levels: number): Json => {
    let spec: Json = { kind: 'boolean' }
    for (let i = 0; i < levels; i += 1) spec = { kind: 'array', maxItems: 2, items: spec }
    return spec
  }

  it('accepts nesting of 6 and refuses 7', () => {
    const six = moduleJson()
    six.functions.getBlockHeight.result = nest(6)
    expect(validateModule(six).ok).toBe(true)
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = nest(7) }, 'nests deeper')
  })

  it('refuses absurd nesting without running out of stack', () => {
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = nest(20_000) }, 'nests deeper')
  })

  it('counts nesting through objects and nullable', () => {
    const object = (inner: Json): Json => ({ kind: 'object', fields: { a: inner } })
    const nullable = (inner: Json): Json => ({ kind: 'nullable', of: inner })
    expectRefusedWith((m) => {
      m.functions.getBlockHeight.result = object(nullable(object(nullable(object(nullable(object({ kind: 'boolean' })))))))
    }, 'nests deeper')
  })

  it('refuses an enum with no values, a duplicate or a non-string', () => {
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = { kind: 'enum', values: [] } }, 'values')
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = { kind: 'enum', values: ['a', 'a'] } }, 'values')
    expectRefusedWith((m) => { m.functions.getBlockHeight.result = { kind: 'enum', values: [1] } }, 'values')
  })

  it('refuses an optional list naming a field the object does not have', () => {
    expectRefusedWith((m) => { m.functions.getUTXOs.result.items.optional = ['nope'] }, 'optional')
  })
})

describe('validateModule: groups, functions and deadlines', () => {
  it('refuses a group no function uses', () => {
    expectRefusedWith((m) => {
      m.groups.spare = { words: 'Spare', risk: 2, section: 'read', learns: 'nothing', privacy: 'nothing' }
    }, 'spare')
  })

  it.each(['constructor', 'prototype', 'then', 'catch', 'finally', 'code', 'toString'])('refuses the reserved group id %s', (id) => {
    expectRefusedWith((m) => {
      m.groups[id] = m.groups.read
      delete m.groups.read
      m.functions.getBlockHeight.group = id
      m.functions.getUTXOs.group = id
      m.profiles = { READONLY: [id] }
    }, 'group id')
  })

  it('refuses a function in a group that does not exist', () => {
    expectRefusedWith((m) => { m.functions.getBlockHeight.group = 'missing' }, 'missing')
  })

  it('refuses a module with no group or no function', () => {
    expectRefusedWith((m) => { m.groups = {}; m.functions = {} }, 'groups')
  })

  it('refuses a risk outside 0 to 10, an unknown section and an unknown effect', () => {
    expectRefusedWith((m) => { m.groups.read.risk = 11 }, 'risk')
    expectRefusedWith((m) => { m.groups.read.risk = -1 }, 'risk')
    expectRefusedWith((m) => { m.groups.read.risk = 2.5 }, 'risk')
    expectRefusedWith((m) => { m.groups.read.section = 'everything' }, 'section')
    expectRefusedWith((m) => { m.functions.getBlockHeight.effect = 'magic' }, 'effect')
  })

  it('accepts a risk below the floor, since the core raises it', () => {
    const module = moduleJson()
    module.groups.read.risk = 0
    expect(validateModule(module).ok).toBe(true)
  })

  it('refuses a deadline of zero, a fraction, or past the longest a call may take', () => {
    expectRefusedWith((m) => { m.functions.getBlockHeight.deadlineMs = 0 }, 'deadlineMs')
    expectRefusedWith((m) => { m.functions.getBlockHeight.deadlineMs = 10.5 }, 'deadlineMs')
    expectRefusedWith((m) => { m.functions.getBlockHeight.deadlineMs = USE_LIMITS.maxCallMs + 1 }, 'deadlineMs')
  })

  it('accepts a deadline of exactly the longest a call may take', () => {
    const module = moduleJson()
    module.functions.getBlockHeight.deadlineMs = USE_LIMITS.maxCallMs
    expect(validateModule(module).ok).toBe(true)
  })

  it('refuses a profile that names a group that does not exist or a bad profile name', () => {
    expectRefusedWith((m) => { m.profiles.READONLY = ['nope'] }, 'nope')
    expectRefusedWith((m) => { m.profiles = { readonly: ['read'] } }, 'profile')
    expectRefusedWith((m) => { m.profiles = { READONLY: [] } }, 'profile')
    expectRefusedWith((m) => { m.profiles = { ['A'.repeat(33)]: ['read'] } }, 'profile name')
    expectRefusedWith((m) => {
      m.profiles = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [`P${i}`, ['read']]))
    }, 'at most 16 profiles')
  })
})

describe('validateModule: routing keys', () => {
  it('refuses a keyedBy argument missing from a function of a page-visible group', () => {
    expectRefusedWith((m) => { m.functions.resolve.args = [m.functions.resolve.args[1]] }, 'namespace', keyedModuleJson)
  })

  it('does not ask a browser-only group to carry the argument', () => {
    const module = keyedModuleJson()
    expect(module.functions.reorder.args.some((arg: Json) => arg.name === 'namespace')).toBe(false)
    expect(validateModule(module).ok).toBe(true)
  })

  it('asks every function once the group is not browser-only', () => {
    expectRefusedWith((m) => { delete m.groups.internal.browserOnly }, 'namespace', keyedModuleJson)
  })

  it('does not excuse the argument for a module that is browser-only only by a group elsewhere', () => {
    expectRefusedWith((m) => { m.functions.resolve.args = [m.functions.resolve.args[1]]; m.groups.internal.browserOnly = true }, 'namespace', keyedModuleJson)
  })

  it('excuses every function of a browser-only module', () => {
    const module = keyedModuleJson()
    module.browserOnly = true
    module.functions.resolve.args = [module.functions.resolve.args[1]]
    expect(validateModule(module).ok).toBe(true)
  })

  it('refuses a key argument that is not a string or an enum, and an unknown key kind', () => {
    expectRefusedWith((m) => { m.functions.resolve.args[0].type = { kind: 'boolean' } }, 'namespace', keyedModuleJson)
    expectRefusedWith((m) => { m.keyedBy.kind = 'region' }, 'keyedBy', keyedModuleJson)
    expectRefusedWith((m) => { m.keyedBy = { arg: 'constructor', kind: 'namespace' } }, 'keyedBy', keyedModuleJson)
  })
})

describe('validateModule: decoders', () => {
  it('refuses a wasm decoder on a core-answered module', () => {
    expectRefusedWith((m) => { m.coreAnswered = true; m.decoder = wasmDecoder() }, 'coreAnswered')
  })

  it('refuses a wasm decoder when only one group is core-answered', () => {
    expectRefusedWith((m) => { m.groups.read.coreAnswered = true; m.decoder = wasmDecoder() }, 'coreAnswered')
  })

  it('allows a builtin decoder next to a core-answered group', () => {
    const module = moduleJson()
    module.groups.read.coreAnswered = true
    module.decoder = { kind: 'builtin', id: 'bitcoin-send' }
    expect(validateModule(module).ok).toBe(true)
  })

  it('refuses a vector fact that holds a character drawing as blank, which the decoder host would spell', () => {
    for (const bad of ['a\u2800b', 'a\u3164b', 'a\ufe0fb', 'a\u200eb']) {
      expectRefusedWith((m) => { m.decoder = wasmDecoder(); m.decoder.vectors = [{ payload: '0a0b', facts: bad }] }, 'facts')
    }
    const spelled = moduleJson()
    spelled.decoder = wasmDecoder()
    spelled.decoder.vectors = [{ payload: '0a0b', facts: 'a\\u{2800}b' }]
    expect(validateModule(spelled).ok).toBe(true)
  })

  const factsRefusal = (facts: string): readonly string[] => refusal((m) => { m.decoder = wasmDecoder(); m.decoder.vectors = [{ payload: '0a0b', facts }] })

  it('says first, for a raw hidden character in a vector fact, to write it as an escape', () => {
    for (const bad of ['send 5\u200e USDC', 'a\u2800b', 'a\u3164b', 'a\ufe0fb']) {
      expect(factsRefusal(bad)[0], bad).toBe('decoder.vectors[0].facts[line 1]: write a character that draws as nothing or as a blank as \\u{...}')
    }
  })

  it('says first, for a tab in a vector fact, to write a space', () => {
    expect(factsRefusal('to\tbob')[0]).toBe('decoder.vectors[0].facts[line 1]: write a tab as a space')
  })

  it.each([['a carriage return', '\r'], ['U+0085', '\u0085'], ['U+2028', '\u2028'], ['U+2029', '\u2029']])('says first, for %s in a vector fact, to write a line break as a new line', (_name, character) => {
    expect(factsRefusal(`Send 1 ETH${character}to bob`)[0]).toBe('decoder.vectors[0].facts[line 1]: write a line break as a new line (\\n)')
    expect(factsRefusal(`first line\nSend 1 ETH${character}to bob`)[0]).toBe('decoder.vectors[0].facts[line 2]: write a line break as a new line (\\n)')
  })

  it('accepts a vector of 8 lines whose last ends in the mark a cut list ends in', () => {
    const cut = moduleJson()
    cut.decoder = wasmDecoder()
    cut.decoder.vectors = [{ payload: '0a0b', facts: [...Array.from({ length: 7 }, (_, index) => `line ${index + 1}`), '\\u{200b}...'].join('\n') }]
    expect(validateModule(cut).ok).toBe(true)
  })

  it('refuses a vector fact the decoder host would never write: a run of white space, a space at either end', () => {
    expect(factsRefusal('Send 1 ETH  to bob')[0]).toBe('decoder.vectors[0].facts[line 1]: write white space as one plain space')
    expect(factsRefusal('Send 1 ETH\u00a0to bob')[0]).toBe('decoder.vectors[0].facts[line 1]: write white space as one plain space')
    expect(factsRefusal(' Send 1 ETH')[0]).toContain('must not start or end with whitespace')
    expect(factsRefusal('Send 1 ETH ')[0]).toContain('must not start or end with whitespace')
    expect(factsRefusal('first line\nsecond  line')[0]).toBe('decoder.vectors[0].facts[line 2]: write white space as one plain space')
    const plain = moduleJson()
    plain.decoder = wasmDecoder()
    plain.decoder.vectors = [{ payload: '0a0b', facts: 'Send 1 ETH to bob\nSecond line' }]
    expect(validateModule(plain).ok).toBe(true)
  })

  it('refuses a wasm decoder with no hash, a malformed hash, or no vectors', () => {
    expectRefusedWith((m) => { m.decoder = wasmDecoder(); delete m.decoder.sha256 }, 'sha256')
    expectRefusedWith((m) => { m.decoder = wasmDecoder(); m.decoder.sha256 = 'ABC' }, 'sha256')
    expectRefusedWith((m) => { m.decoder = wasmDecoder(); m.decoder.sha256 = 'A'.repeat(64) }, 'sha256')
    expectRefusedWith((m) => { m.decoder = wasmDecoder(); delete m.decoder.vectors }, 'vectors')
    expectRefusedWith((m) => { m.decoder = wasmDecoder(); m.decoder.vectors = [] }, 'vectors')
  })

  it('refuses a decoder file that leaves the bundle', () => {
    for (const file of ['../x.wasm', '/etc/x.wasm', 'a/../../x.wasm', 'a\\b.wasm', 'a//b.wasm', '', './x.wasm']) {
      expectRefusedWith((m) => { m.decoder = wasmDecoder(); m.decoder.file = file }, 'file')
    }
  })

  it('takes vector facts as up to 8 clean lines of at most 200 characters joined by a line feed', () => {
    const withFacts = (facts: string): Json => ({ ...wasmDecoder(), vectors: [{ payload: '0a', facts }] })
    const ok = (facts: string): boolean => { const m = moduleJson(); m.decoder = withFacts(facts); return validateModule(m).ok }
    expect(ok('a\nb')).toBe(true)
    expect(ok('x'.repeat(200))).toBe(true)
    expect(ok('x'.repeat(201))).toBe(false)
    expect(ok(Array.from({ length: 9 }, () => 'a').join('\n'))).toBe(false)
    expect(ok('a\n\nb')).toBe(false)
    expect(ok('a \nb')).toBe(false)
    expect(ok('a\r\nb')).toBe(false)
  })

  it('refuses a malformed vector payload and unknown decoder kinds', () => {
    expectRefusedWith((m) => { m.decoder = wasmDecoder(); m.decoder.vectors[0].payload = 'xyz' }, 'payload')
    expectRefusedWith((m) => { m.decoder = { kind: 'script', id: 'x' } }, 'decoder')
    expectRefusedWith((m) => { m.decoder = { kind: 'builtin', id: 'Bad Id' } }, 'decoder')
  })
})

describe('validateModule: behaviour', () => {
  it('refuses a vector for a function the module does not define', () => {
    expectRefusedWith((m) => { m.behaviour.vectors[0].fn = 'nothing' }, 'nothing')
  })

  it('refuses a vector with the wrong number of arguments', () => {
    expectRefusedWith((m) => { m.behaviour.vectors[1].args = [] }, 'arguments')
  })

  it('accepts a vector with or without an optional trailing argument, and no other count', () => {
    const module = moduleJson()
    module.functions.getUTXOs.args.push({ name: 'limit', type: { kind: 'integer', min: 0, max: 100 }, optional: true })
    const vector = (args: unknown[]): Json => ({ fn: 'getUTXOs', args, expect: { kind: 'shape' } })
    module.behaviour.vectors.push(vector(['00']), vector(['00', 5]))
    expect(validateModule(module).ok).toBe(true)
    module.behaviour.vectors.push(vector([]))
    expect(validateModule(module).ok).toBe(false)
    module.behaviour.vectors.pop()
    module.behaviour.vectors.push(vector(['00', 5, 6]))
    expect(validateModule(module).ok).toBe(false)
  })

  it('refuses an unknown expectation and an unknown error code', () => {
    expectRefusedWith((m) => { m.behaviour.vectors[0].expect = { kind: 'maybe' } }, 'expect')
    expectRefusedWith((m) => { m.behaviour.vectors[1].expect = { kind: 'error', code: 'boom' } }, 'code')
  })

  it('takes a behaviour text of 6000 characters and refuses one of 6001', () => {
    const module = moduleJson()
    module.behaviour.text = 'x'.repeat(6000)
    expect(validateModule(module).ok).toBe(true)
    expectRefusedWith((m) => { m.behaviour.text = 'x'.repeat(6001) }, 'behaviour.text')
  })

  it('refuses too many vectors', () => {
    expectRefusedWith((m) => { m.behaviour.vectors = Array.from({ length: 201 }, () => ({ fn: 'getBlockHeight', args: [], expect: { kind: 'shape' } })) }, 'vectors')
  })
})

describe('validateModule: the result', () => {
  it('reports every problem at once, with the path of each', () => {
    const errors = refusal((m) => { m.title = ''; m.groups.read.risk = 99; m.functions.getBlockHeight.deadlineMs = 0 })
    expect(errors.length).toBeGreaterThanOrEqual(3)
    expect(errors.some((e) => e.includes('title'))).toBe(true)
    expect(errors.some((e) => e.includes('groups.read.risk'))).toBe(true)
    expect(errors.some((e) => e.includes('functions.getBlockHeight.deadlineMs'))).toBe(true)
  })

  it('does not change the input', () => {
    const module = moduleJson()
    const before = JSON.stringify(module)
    validateModule(module)
    expect(JSON.stringify(module)).toBe(before)
  })
})

describe('the words of a refusal', () => {
  const errorsOf = (input: Json): readonly string[] => {
    const result = validateModule(input)
    return result.ok ? [] : result.errors
  }

  it('spell the hidden characters of a declaration\'s own keys, so a terminal acts on none', () => {
    const module = moduleJson() as Json
    const groups = module.groups as Json
    groups['a\u001bb\u202e'] = groups[Object.keys(groups)[0] ?? '']
    const errors = errorsOf(module)
    expect(errors.join()).toContain('groups.a\\u{1b}b\\u{202e}')
    expect(errors.join()).not.toMatch(/[\u001b\u202e]/)
  })

  it('refuses words that are only spaces', () => {
    const module = moduleJson() as Json
    const [group] = Object.values(module.groups as Json) as Json[]
    group!.words = '   '
    expect(errorsOf(module).some((error) => error.includes('.words'))).toBe(true)
  })
})
