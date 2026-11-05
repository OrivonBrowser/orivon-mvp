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
