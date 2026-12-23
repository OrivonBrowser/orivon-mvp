// The three published slots behind `orivon.trust.websiteScore`, a page's `<orivon-mark>` elements and `orivon.trust.mark`: fields of `SubsystemContext` read live.
// Split from registry.ts, which lists the rest. Tied to Electron through the context it extends; imports nothing from electron at runtime.
import type { MarkResult, WebsiteScore } from '../contracts/index.js'
import type { PageMark } from './browsing/page-mark.js'
import type { SubsystemContext } from './registry.js'
import { createPublishedSlot } from './published-slot.js'

export interface MarksContext {
  /**
   * `orivon.trust.websiteScore`'s lookup (ADR-0058), which asks the person's Web3 Score providers through the shell's
   * settings and network stack. Published in `main/index.ts` once the shell exists, so a reader treats `undefined` as
   * routine early in startup and reads it at the moment of the call, as `../broker/transport/ipc.ts` does. `way`, on each lookup here, is how the
   * page that asks leaves (`route/route-state.ts`'s `PageWay`): what is read for it leaves by it.
   */
  readonly websiteScore: ((origin: string, address: string, way?: string) => Promise<WebsiteScore>) | undefined
  /** `orivon.trust.mark`'s lookup: the same providers and allowance as `websiteScore`, answered as an `<orivon-mark>` draws. Published beside `websiteScore`. */
  readonly websiteMark: ((origin: string, of: string, way?: string) => Promise<MarkResult>) | undefined
  /** The same lookup before it is reduced to what a page may read: the look, the warnings and why a mark is neutral, which the browser's own `<orivon-mark>` drawing and card use. */
  readonly pageMark: ((origin: string, subject: string, way?: string) => Promise<PageMark>) | undefined
}

const SECOND_ALLOWANCE = 'a second one would keep a second allowance for the same origin, and a page could spend both'
export const websiteScoreSlot = createPublishedSlot<(origin: string, address: string, way?: string) => Promise<WebsiteScore>>('websiteScore', 'a second one would keep a second set of per-caller caches, and a page could tell them apart')
export const websiteMarkSlot = createPublishedSlot<(origin: string, of: string, way?: string) => Promise<MarkResult>>('websiteMark', SECOND_ALLOWANCE)
export const pageMarkSlot = createPublishedSlot<(origin: string, subject: string, way?: string) => Promise<PageMark>>('pageMark', SECOND_ALLOWANCE)

/** The one sanctioned way to set `ctx.websiteMark` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishWebsiteMark (ctx: SubsystemContext, websiteMark: (origin: string, of: string, way?: string) => Promise<MarkResult>): void {
  websiteMarkSlot.publish(ctx, websiteMark)
}

/** The one sanctioned way to set `ctx.pageMark` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishPageMark (ctx: SubsystemContext, pageMark: (origin: string, subject: string, way?: string) => Promise<PageMark>): void {
  pageMarkSlot.publish(ctx, pageMark)
}

/** The one sanctioned way to set `ctx.websiteScore` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishWebsiteScore (ctx: SubsystemContext, websiteScore: (origin: string, address: string, way?: string) => Promise<WebsiteScore>): void {
  websiteScoreSlot.publish(ctx, websiteScore)
}
