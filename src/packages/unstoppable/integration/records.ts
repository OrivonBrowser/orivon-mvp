// What a name's records say of its site, by Unstoppable Domains' own order for browsers
// (https://docs.unstoppabledomains.com/web3/resolution/guides/browser-resolution/algorithm): content on IPFS or Swarm first, the older IPFS key when no newer one is set, then
// the web address a name forwards to. A name's holder writes these as free text, so each is read into an address a person can read or it is no record.
import { readText, writtenOf } from '../../../standards/record-reading.js'
import type { RecordPointer } from '../../../standards/record-reading.js'
import { homeOf } from './endings.js'

/** The keys read, each in every lookup. A Solana server answers for ten accounts at once at most, and a name is two of them besides its records, so an eighth key is the last (`solana.ts`). */
export const KEYS = ['dweb.ipfs.hash', 'ipfs.html.value', 'dweb.bzz.hash', 'browser.redirect_url', 'ipfs.redirect_domain.value', 'browser.preferred_protocols', 'dns.A', 'dns.CNAME'] as const
export type Key = (typeof KEYS)[number]

/** The records of a name somebody holds, by key; a key that is not set is absent. */
export type Held = Partial<Readonly<Record<Key, string>>>

type Listed = 'ipfs' | 'bzz' | 'https' | 'http'
interface Written { readonly type: string, readonly value: string }

export interface TextAnswer {
  readonly ownerDefault: Written | null
  readonly records: ReadonlyArray<{ readonly type: Listed, readonly value: string }>
}

/** The most a value may hold, as the standard bounds one. */
const MAX_VALUE = 2048
/** The order of content when the holder states none. */
const DEFAULT_ORDER: readonly Listed[] = ['bzz', 'ipfs']

/** An IPFS address under a web gateway, `https://<host>/ipfs/<cid>` or `https://<cid>.ipfs.<host>/`: the content is what the holder named, so the host is not kept. */
const PATH_GATEWAY = /^https?:\/\/[^/?#@\\]+\/(ipfs|ipns)\/([A-Za-z0-9]+)\/?(?:\?[^#]*)?$/
const SUBDOMAIN_GATEWAY = /^https?:\/\/([A-Za-z0-9]+)\.(ipfs|ipns)\.[^/?#@\\]+\/?$/
const PREFIXED = /^(?:(ipfs|ipns):\/\/|\/(ipfs|ipns)\/)([A-Za-z0-9]+)\/?$/
const BARE = /^([A-Za-z0-9]+)\/?$/
const SWARM = /^(?:bzz:\/\/)?([0-9a-fA-F]{64})\/?$/

function written (type: Listed, pointer: RecordPointer | undefined): Written | undefined {
  const text = pointer === undefined || pointer.kind === 'unsupported' ? undefined : writtenOf(pointer)
  return text === undefined || text.value.length > MAX_VALUE ? undefined : { type: text.protocol, value: text.value }
}

const ipfs = (scheme: string, id: string): Written | undefined => written('ipfs', readText('ipfs', `${scheme}://${id}`))

function fromGateway (text: string): Written | undefined {
  const path = PATH_GATEWAY.exec(text)
  if (path !== null) return ipfs(path[1] as string, path[2] as string)
  const subdomain = SUBDOMAIN_GATEWAY.exec(text)
  return subdomain === null ? undefined : ipfs(subdomain[2] as string, subdomain[1] as string)
}

/** The IPFS or IPNS address an IPFS key names; undefined for text that names none, or a file inside a site, which cannot be a site's root. */
function ipfsOf (value: string | undefined): Written | undefined {
  if (value === undefined) return undefined
  const text = value.trim()
  const prefixed = PREFIXED.exec(text)
  if (prefixed !== null) return ipfs((prefixed[1] ?? prefixed[2]) as string, prefixed[3] as string)
  const bare = BARE.exec(text)
  // An IPNS key is written with no word for what it is, and no CID of content reads as one.
  if (bare !== null) return ipfs('ipfs', bare[1] as string) ?? ipfs('ipns', bare[1] as string)
  return fromGateway(text)
}

function swarmOf (value: string | undefined): Written | undefined {
  const found = value === undefined ? null : SWARM.exec(value.trim())
  return found === null ? undefined : written('bzz', readText('bzz', `bzz://${(found[1] as string).toLowerCase()}`))
}

/** Where a name forwards to. The older key holds a domain as often as an address; a name no DNS serves has no web server, so one that forwards to such a name forwards nowhere. */
function forwardOf (value: string | undefined): Written | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const text = /^[a-z][a-z0-9+.-]*:/i.test(value.trim()) ? value.trim() : `https://${value.trim()}`
  const content = fromGateway(text)
  if (content !== undefined) return content
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  const type = url.protocol === 'https:' ? 'https' : url.protocol === 'http:' ? 'http' : undefined
  const labels = url.hostname.replace(/\.$/, '').split('.')
  if (type === undefined || labels.length < 2 || homeOf(labels.at(-1) as string) !== undefined) return undefined
  return written(type, readText(type, url.href))
}

/** The protocols the holder prefers, first to last, those not named after them in the default order. */
function orderOf (preferred: string | undefined): readonly Listed[] {
  let stated: readonly unknown[] = []
  try {
    const parsed: unknown = JSON.parse(preferred ?? '[]')
    if (Array.isArray(parsed)) stated = parsed
  } catch {}
  return [...new Set([...stated.filter((each): each is Listed => (DEFAULT_ORDER as readonly unknown[]).includes(each)), ...DEFAULT_ORDER])]
}

const isWeb = ({ type }: Written): boolean => type === 'https' || type === 'http'
const listedAs = ({ type, value }: Written): { readonly type: Listed, readonly value: string } => ({ type: type === 'ipns' ? 'ipfs' : type as Listed, value })

/** The answer for the records of a name somebody holds. A name's default is content alone, by the standard, so a web address is listed and never the default. */
export function answerOf (held: Held): TextAnswer {
  const forward = forwardOf(held['browser.redirect_url']) ?? forwardOf(held['ipfs.redirect_domain.value'])
  const content = [swarmOf(held['dweb.bzz.hash']), ipfsOf(held['dweb.ipfs.hash']) ?? ipfsOf(held['ipfs.html.value'])].filter((each) => each !== undefined)
  if (content.length === 0) {
    if (forward === undefined) return { ownerDefault: null, records: [] }
    return isWeb(forward) ? { ownerDefault: null, records: [listedAs(forward)] } : { ownerDefault: forward, records: [] }
  }
  const order = orderOf(held['browser.preferred_protocols'])
  const [first, ...rest] = content.toSorted((a, b) => order.indexOf(listedAs(a).type) - order.indexOf(listedAs(b).type))
  return { ownerDefault: first ?? null, records: rest.map(listedAs) }
}

/** Whether the only thing a name says of a site is the address of a server, which no certificate can tie to the name. */
export const namesOnlyAServer = (held: Held): boolean => (['dns.A', 'dns.CNAME'] as const).some((key) => held[key] !== undefined && held[key] !== '' && held[key] !== '[]')
