// The shape of a page's `pay.*` control messages, checked before anything is asked or shown. A page names a request, or the id of a payment
// it holds; the origin, the tab, the input and the permission are the browser's. This reads shapes and sizes only: which unit the browser
// lists and whether an address is in its chain's form is main's to say (src/main/payments/pay-offer.ts).

import { PAY_LIMITS } from '../../contracts/index.js'
import type { PaymentAccept, PaymentRequest, PaymentStatus } from '../../contracts/index.js'

/** `pay.request`: the request, and nothing else. */
export interface PayRequestParams { readonly request: PaymentRequest }
/** `pay.status`: the id of the page's own payment, and the status it last read when it waits for a change. */
export interface PayStatusParams { readonly id: string, readonly since?: PaymentStatus }

const STATUSES: readonly string[] = ['asking', 'paying', 'paid', 'denied', 'failed']
const MAX_ID = 128
/** At least the longest invoice main reads (`MAX_INVOICE_CHARS` in src/payments/lightning/bolt11.ts); the transport must not import the planner, so main refuses a longer one itself. */
const MAX_INVOICE = 4096

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function hasOnly (value: object, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))
}

/** A string within `max` characters; absent only when `optional`. */
function text (value: unknown, max: number, optional = false): boolean {
  return value === undefined ? optional : typeof value === 'string' && value.length <= max
}

// By index: `every` skips the holes of a sparse array, and a hole would reach the host as `undefined`.
function everyAccept (accepts: readonly unknown[]): boolean {
  for (let i = 0; i < accepts.length; i++) if (!isAccept(accepts[i])) return false
  return true
}

function isAccept (value: unknown): value is PaymentAccept {
  if (!isRecord(value) || !hasOnly(value, ['code', 'asset', 'to', 'chain', 'lightning'])) return false
  return text(value['code'], 64) && text(value['to'], 128) &&
    text(value['asset'], 32, true) && text(value['chain'], 32, true) && text(value['lightning'], MAX_INVOICE, true)
}

export function isPayRequestParams (payload: unknown): payload is PayRequestParams {
  if (!isRecord(payload) || !hasOnly(payload, ['request'])) return false
  const request = payload['request']
  if (!isRecord(request) || !hasOnly(request, ['amount', 'accepts', 'reference', 'deadline'])) return false
  const amount = request['amount']
  if (!isRecord(amount) || !hasOnly(amount, ['value', 'unit']) || !text(amount['value'], 64) || !text(amount['unit'], 16)) return false
  const accepts = request['accepts']
  if (!Array.isArray(accepts) || accepts.length < 1 || accepts.length > PAY_LIMITS.accepts || !everyAccept(accepts)) return false
  return text(request['reference'], 400, true) && text(request['deadline'], 40, true)
}

export function isPayStatusParams (payload: unknown): payload is PayStatusParams {
  if (!isRecord(payload) || !hasOnly(payload, ['id', 'since'])) return false
  const { id, since } = payload
  return typeof id === 'string' && id.length >= 1 && id.length <= MAX_ID && (since === undefined || (typeof since === 'string' && STATUSES.includes(since)))
}
