import type { StandardModule } from '../module-format.js'

/** A valid module as parsed JSON; each call returns a fresh copy a test may break one part of. */
export function moduleJson (): Record<string, any> {
  return JSON.parse(JSON.stringify({
    format: 'orivon-standard/1',
    code: 'BTC_NET_0_1',
    kind: 'network-node',
    title: 'Bitcoin network',
    waitWords: 'Asking your Bitcoin node',
    description: 'Read the Bitcoin chain and send a transaction already signed.',
    profiles: { READONLY: ['read'] },
    groups: {
      read: {
        words: 'Read your Bitcoin balances and history',
        risk: 2,
        section: 'read',
        learns: 'the addresses asked about',
        privacy: 'the addresses you share with this site'
      },
      broadcast: {
        words: 'Send transactions you have signed',
        risk: 4,
        section: 'write',
        learns: 'the transaction sent',
        privacy: 'that you sent it'
      }
    },
    functions: {
      getBlockHeight: {
        group: 'read',
        args: [],
        result: { kind: 'integer', min: 0, max: 100000000 },
        deadlineMs: 10000,
        effect: 'network'
      },
      getUTXOs: {
        group: 'read',
        args: [{ name: 'script', type: { kind: 'bytes', maxBytes: 128 } }],
        result: {
          kind: 'array',
          maxItems: 1000,
          items: {
            kind: 'object',
            fields: {
              txid: { kind: 'string', maxLength: 64 },
              index: { kind: 'integer', min: 0, max: 4294967295 },
              sats: { kind: 'integer', min: 0, max: 2100000000000000 }
            }
          }
        },
        deadlineMs: 20000,
        effect: 'network'
      },
      broadcastTransaction: {
        group: 'broadcast',
        args: [{ name: 'transaction', type: { kind: 'bytes', maxBytes: 400000 } }],
        result: { kind: 'string', maxLength: 64 },
        deadlineMs: 30000,
        effect: 'network'
      }
    },
    behaviour: {
      text: 'getBlockHeight answers the height of the best chain.',
      vectors: [
        { fn: 'getBlockHeight', args: [], expect: { kind: 'shape' }, live: true },
        { fn: 'getUTXOs', args: ['not hex'], expect: { kind: 'error', code: 'invalid' } }
      ]
    }
  }))
}

export const HEX_64 = 'a'.repeat(64)

/** The module with a keyedBy and a name-keyed function, shaped like a resolver. */
export function keyedModuleJson (): Record<string, any> {
  return JSON.parse(JSON.stringify({
    format: 'orivon-standard/1',
    code: 'NAMES_0_1',
    kind: 'name-resolution',
    title: 'Names',
    waitWords: 'Resolving a name',
    description: 'Resolve names of one namespace.',
    keyedBy: { arg: 'namespace', kind: 'namespace' },
    groups: {
      resolve: { words: 'Resolve names', risk: 2, section: 'name-resolution', learns: 'the names', privacy: 'the answers' },
      internal: { words: 'Order providers', risk: 2, section: 'read', learns: 'nothing', privacy: 'nothing', browserOnly: true }
    },
    functions: {
      resolve: {
        group: 'resolve',
        args: [{ name: 'namespace', type: { kind: 'enum', values: ['ens', 'dns'] } }, { name: 'name', type: { kind: 'string', maxLength: 253 } }],
        result: { kind: 'nullable', of: { kind: 'string', maxLength: 2048 } },
        deadlineMs: 15000,
        effect: 'network'
      },
      reorder: {
        group: 'internal',
        args: [{ name: 'order', type: { kind: 'array', maxItems: 16, items: { kind: 'string', maxLength: 64 } } }],
        result: { kind: 'boolean' },
        deadlineMs: 1000,
        effect: 'local'
      }
    },
    behaviour: { text: 'resolve answers the record or null.', vectors: [] }
  }))
}

/** A network node's module that, as the convention has it, also defines the group the browser uses to switch on sharing bandwidth and storage. */
export function sharingModuleJson (code = 'SEED_NET_0_1@seeds.eth'): Record<string, any> {
  const module = moduleJson()
  const { profiles: _profiles, ...rest } = module
  return {
    ...rest,
    code,
    groups: {
      ...module.groups,
      share: { words: 'Seed what you hold to other peers', risk: 2, section: 'resource-sharing', learns: 'that this computer holds the data', privacy: 'nothing', browserOnly: true }
    },
    functions: {
      ...module.functions,
      setSharing: { group: 'share', args: [{ name: 'on', type: { kind: 'boolean' } }], result: { kind: 'boolean' }, deadlineMs: 1000, effect: 'local' }
    }
  }
}

/** `moduleJson` plus `watchBlocks`, a function that streams the heights it sees and ends with how many it sent. */
export function streamModuleJson (): Record<string, any> {
  const module = moduleJson()
  module.functions.watchBlocks = {
    group: 'read',
    args: [{ name: 'from', type: { kind: 'integer', min: 0, max: 100000000 } }],
    result: {
      kind: 'stream',
      item: { kind: 'integer', min: 0, max: 100000000 },
      final: { kind: 'object', fields: { sent: { kind: 'integer', min: 0, max: 1000000 } } }
    },
    deadlineMs: 30000,
    effect: 'network'
  }
  return module
}

export type FixtureModule = StandardModule

const TOKENS = { kind: 'integer', min: 0, max: 1_000_000_000 }

/**
 * A module with one metered group, shaped like a language model's: `respond` streams text and ends with the tokens it used (which it may leave
 * out), `answer` is the same as one value, and `models` spends nothing. The request may leave out the bound, so the meter states what that counts as.
 */
export function meteredModuleJson (): Record<string, any> {
  const request = {
    name: 'request',
    type: { kind: 'object', fields: { prompt: { kind: 'string', maxLength: 1000 }, maxOutputTokens: { kind: 'integer', min: 1, max: 100000 } }, optional: ['maxOutputTokens'] }
  }
  const usage = { kind: 'object', fields: { inputTokens: TOKENS, outputTokens: TOKENS } }
  return JSON.parse(JSON.stringify({
    format: 'orivon-standard/1',
    code: 'TOKENS_0_1@tokens.eth',
    kind: 'network-node',
    title: 'Tokens',
    waitWords: 'Spending tokens',
    description: 'Answers a prompt and says how many tokens it used. A fixture of Orivon\'s own tests.',
    groups: {
      spend: {
        words: 'Spend tokens',
        risk: 3,
        section: 'read',
        learns: 'the prompt',
        privacy: 'the answers it asks for',
        meter: { unit: 'tokens', used: ['usage.inputTokens', 'usage.outputTokens'], bound: 'request.maxOutputTokens', boundDefault: 4000 }
      }
    },
    functions: {
      models: { group: 'spend', unmetered: true, args: [], result: { kind: 'array', maxItems: 8, items: { kind: 'string', maxLength: 64 } }, deadlineMs: 5000, effect: 'network' },
      respond: {
        group: 'spend',
        args: [request],
        result: {
          kind: 'stream',
          item: { kind: 'string', maxLength: 1000 },
          final: { kind: 'object', fields: { stopReason: { kind: 'enum', values: ['end', 'length'] }, usage }, optional: ['usage'] }
        },
        deadlineMs: 20000,
        effect: 'network'
      },
      answer: {
        group: 'spend',
        args: [request],
        result: { kind: 'object', fields: { text: { kind: 'string', maxLength: 1000 }, usage }, optional: ['usage'] },
        deadlineMs: 20000,
        effect: 'network'
      }
    },
    behaviour: { text: 'respond streams the answer and ends with the tokens used; answer is the same as one value; models lists the names on offer.', vectors: [] }
  }))
}

/**
 * `meteredModuleJson` for a request that carries input: a prompt of up to 1 MiB and up to eight pictures (each a run of bytes, counted at 5000 whatever its
 * length), a stream whose items are text or a running total of the usage, and a meter that adds the request to the bound of a call with no report.
 */
export function meteredInputModuleJson (): Record<string, any> {
  const module = meteredModuleJson()
  const usage = { kind: 'object', fields: { inputTokens: TOKENS, outputTokens: TOKENS } }
  const request = {
    name: 'request',
    type: {
      kind: 'object',
      fields: {
        prompt: { kind: 'string', maxLength: 1_048_576 },
        pictures: { kind: 'array', maxItems: 8, items: { kind: 'bytes', maxBytes: 1_048_576 } },
        maxOutputTokens: { kind: 'integer', min: 1, max: 100000 }
      },
      optional: ['pictures', 'maxOutputTokens']
    }
  }
  module.groups.spend.meter.input = { arg: 'request', perBlob: 5000 }
  module.functions.respond.args = [request]
  module.functions.answer.args = [request]
  module.functions.respond.result.item = { kind: 'object', fields: { text: { kind: 'string', maxLength: 1000 }, usage }, optional: ['text', 'usage'] }
  return module
}

/** A module whose `publish` group the person confirms for each call of `announce` (naming an address), and not for `listed` or `watch`. */
export function confirmedModuleJson (): Record<string, any> {
  return JSON.parse(JSON.stringify({
    format: 'orivon-standard/1',
    code: 'FIXTURE_PUBLISH_0_1',
    kind: 'network-node',
    title: 'Fixture publishing',
    waitWords: 'your fixture node',
    description: 'Announce a folder a site keeps, and list what it announced.',
    groups: {
      publish: {
        words: 'Publish files from this computer',
        risk: 6,
        section: 'write',
        learns: 'which folders the site announces',
        privacy: 'that this computer serves these files',
        confirmEachCall: { functions: ['announce'], address: 'address', scan: true }
      }
    },
    functions: {
      announce: {
        group: 'publish',
        args: [{ name: 'address', type: { kind: 'string', maxLength: 200 } }, { name: 'label', type: { kind: 'string', maxLength: 64 }, optional: true }],
        result: { kind: 'boolean' },
        deadlineMs: 30000,
        effect: 'network'
      },
      listed: { group: 'publish', args: [], result: { kind: 'array', maxItems: 16, items: { kind: 'string', maxLength: 200 } }, deadlineMs: 5000, effect: 'local' },
      watch: { group: 'publish', args: [], result: { kind: 'stream', item: { kind: 'string', maxLength: 64 }, final: { kind: 'boolean' } }, deadlineMs: 5000, effect: 'network' }
    },
    behaviour: { text: 'announce answers true.', vectors: [] }
  }))
}

/**
 * A module whose `publish` group the person confirms for each call of `upload` (which names what it publishes by `uploadId`) and `retarget` (which names an address and no upload), with the
 * check before publishing reading `upload` through the browser-only group `scan`: `listing` lists a folder of the upload, `reading` reads one of its files.
 */
export function sourcedModuleJson (): Record<string, any> {
  const folder = { kind: 'object', fields: { kind: { kind: 'enum', values: ['file', 'folder'] }, entries: { kind: 'array', maxItems: 1000, items: { kind: 'object', fields: { name: { kind: 'string', maxLength: 255 }, kind: { kind: 'enum', values: ['file', 'folder', 'other'] }, size: { kind: 'integer', min: 0, max: 9007199254740991 } } } }, more: { kind: 'boolean' } } }
  const scanArgs = [{ name: 'uploadId', type: { kind: 'string', maxLength: 64 } }, { name: 'path', type: { kind: 'string', maxLength: 1024 } }]
  return JSON.parse(JSON.stringify({
    format: 'orivon-standard/1',
    code: 'FIXTURE_UPLOAD_0_1',
    kind: 'network-node',
    title: 'Fixture upload',
    waitWords: 'your fixture node',
    description: 'Upload the files a site hands over, point a name at a reference, and let the browser read what an upload holds.',
    groups: {
      publish: {
        words: 'Upload files to the fixture network',
        risk: 7,
        section: 'write',
        learns: 'which files the site uploads',
        privacy: 'that this computer uploads these files',
        confirmEachCall: { functions: ['upload', 'retarget'], address: 'reference', scan: { by: 'uploadId', list: 'listing', read: 'reading' } }
      },
      scan: {
        words: 'Read what an upload holds, for the check before it',
        risk: 2,
        section: 'read',
        learns: 'the files of an upload that is about to go',
        privacy: 'nothing: a site cannot ask for this group',
        browserOnly: true
      }
    },
    functions: {
      upload: { group: 'publish', args: [{ name: 'uploadId', type: { kind: 'string', maxLength: 64 } }], result: { kind: 'boolean' }, deadlineMs: 30000, effect: 'network' },
      retarget: { group: 'publish', args: [{ name: 'label', type: { kind: 'string', maxLength: 64 } }, { name: 'reference', type: { kind: 'string', maxLength: 128 } }], result: { kind: 'boolean' }, deadlineMs: 30000, effect: 'network' },
      listing: { group: 'scan', args: scanArgs, result: folder, deadlineMs: 15000, effect: 'local' },
      reading: { group: 'scan', args: scanArgs, result: { kind: 'bytes', maxBytes: 4194304 }, deadlineMs: 30000, effect: 'local' }
    },
    behaviour: { text: 'upload and retarget answer true; listing and reading answer what an upload holds.', vectors: [] }
  }))
}
