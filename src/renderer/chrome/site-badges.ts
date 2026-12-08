import type { SiteSummary } from '../../main/permissions/site-info-controller.js'
import type { Web3Score } from '../../main/browsing/site-trust.js'
import type { ShellState, TabState } from '../../main/shell/tabs.js'
import { paintAddedMark, paintMark, paintShield, shieldLabel, web3Shield } from '../web3-shield.js'
import type { ChromeContext, ChromeModule } from './context.js'
import { hasSite, must } from './context.js'
import { MISSING_NOTE } from './content-dot.js'

function originOf (url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

const WEB3_SCORE_OVERLAY = 'web3-score'

/** How soon a shield whose provider was still being asked asks again. */
const PENDING_RETRY_MS = 2_000
/** How soon, and how many times, a shield whose provider could not be reached asks again (a tunnel that was still coming up may answer by then); main says how soon when the route is a slow one. */
const UNREACHABLE_RETRY_MS = 30_000
const UNREACHABLE_RETRIES = 8

/** What the address pill says about the active site: the Web3 Score shield and its mark, and the key for
 * the permissions this site has asked for. Both answers come from main a moment after the push that asked,
 * so each remembers what it asked to drop a stale response. */
export function createSiteBadges (): ChromeModule {
  let web3ScoreBtn: HTMLButtonElement | undefined
  let web3MarkEl: HTMLButtonElement | undefined
  let web3AddedEl: HTMLElement | undefined
  let sitePermissionsBtn: HTMLButtonElement | undefined
  let shieldEl: SVGSVGElement | undefined
  let shieldRequestUrl: string | null = null
  let pendingRetry: ReturnType<typeof setTimeout> | undefined
  let unreachableRetries = 0
  let shieldOrigin: string | null = null
  let permissionsRequestUrl: string | null = null
  let connectionSecure = false
  let shownScore: Web3Score | null = null

  function applyShield (score: Web3Score | null): void {
    if (shieldEl === undefined || web3ScoreBtn === undefined || web3MarkEl === undefined || web3AddedEl === undefined) return
    shownScore = score
    paintShield(shieldEl, score?.level ?? null)
    paintMark(web3MarkEl, score?.level ?? null, score?.unscored === true, score?.unprotected === true, (score?.warnings.length ?? 0) > 0, score?.look)
    paintAddedMark(web3AddedEl, score?.look)
    const label = shieldLabel(score)
    web3ScoreBtn.title = label
    web3ScoreBtn.setAttribute('aria-label', label)
    // Every mark is a control: it opens the card that says what the levels mean, with this site's level marked.
    const markLabel = `${label}. What the Web3 Score levels mean`
    web3MarkEl.title = markLabel
    web3MarkEl.setAttribute('aria-label', markLabel)
  }

  /** The shield's displayed-level query, resolved the same lagging, per-active-tab way the permissions key
   * is. A new origin clears the shield and mark first; a push for the SAME origin (a title, a favicon, a
   * load finishing) keeps the level it already shows while re-asking, or every push would flash it grey. */
  function updateShield (active: TabState | undefined, ctx: ChromeContext): void {
    // Skip isNewTab: in dev mode the dashboard's own URL is a plain http://localhost:... address, which has
    // no Website level to show -- an internal page, not a real signal about anything the user visited.
    if (!hasSite(active)) {
      shieldRequestUrl = null
      shieldOrigin = null
      applyShield(null)
      return
    }
    const url = active.url
    shieldRequestUrl = url
    const origin = originOf(url)
    if (origin !== shieldOrigin) {
      shieldOrigin = origin
      unreachableRetries = 0
      applyShield(null)
    }
    askShield(url, ctx)
  }

  function askShield (url: string, ctx: ChromeContext): void {
    void ctx.shell.web3ScoreFor(url).then((score) => {
      if (shieldRequestUrl !== url) return // the active tab moved on; this answer is stale
      applyShield(score)
      // A slow provider (a cold read through an integration's scheme) answers after the page has stopped pushing state; one that could not be reached is tried again a few times.
      const again = score?.pending === true || score?.asking === true || score?.markPending === true ? PENDING_RETRY_MS : score?.unreachable === true && unreachableRetries < UNREACHABLE_RETRIES ? score.retryMs ?? UNREACHABLE_RETRY_MS : undefined
      if (again === undefined) return
      clearTimeout(pendingRetry)
      pendingRetry = setTimeout(() => {
        if (shieldRequestUrl !== url) return
        if (score?.pending !== true && score?.markPending !== true) unreachableRetries += 1
        askShield(url, ctx)
      }, again)
    })
  }

  function applyPermissionsBadge (summary: SiteSummary): void {
    if (sitePermissionsBtn === undefined) return
    sitePermissionsBtn.hidden = !summary.asked
    sitePermissionsBtn.classList.toggle('has-warning', summary.warning)
    const permissions = summary.warning ? 'Permissions — this site has an unlimited grant' : 'Permissions'
    sitePermissionsBtn.toggleAttribute('data-missing', summary.missing)
    const label = [permissions, ...(summary.missing ? [MISSING_NOTE] : []), ...(connectionSecure ? ['Connection is secure'] : [])].join('. ')
    sitePermissionsBtn.title = label
    sitePermissionsBtn.setAttribute('aria-label', label)
  }

  /** The key stays hidden until the active site has asked for something at all: an ordinary website carries none. */
  function updatePermissionsBadge (active: TabState | undefined, ctx: ChromeContext): void {
    const url = hasSite(active) ? active.url : null
    permissionsRequestUrl = url
    connectionSecure = active?.connection === 'secure'
    if (url === null) {
      applyPermissionsBadge({ asked: false, warning: false, missing: false })
      return
    }
    void ctx.shell.siteSummaryFor(url).then((summary) => {
      if (permissionsRequestUrl === url) applyPermissionsBadge(summary)
    })
  }

  return {
    name: 'site-badges',
    init: (ctx) => {
      const scoreBtn = must(document.querySelector<HTMLButtonElement>('#web3-score-btn'), '#web3-score-btn missing')
      // index.html ships this button empty -- built here, once, so applyShield only ever repaints an
      // existing element rather than replacing the button's whole content on every state push.
      shieldEl = web3Shield()
      scoreBtn.append(shieldEl)
      web3ScoreBtn = scoreBtn
      web3MarkEl = must(document.querySelector<HTMLButtonElement>('#web3-mark'), '#web3-mark missing')
      web3AddedEl = must(document.querySelector<HTMLElement>('#web3-mark-added'), '#web3-mark-added missing')
      const markEl = web3MarkEl
      markEl.addEventListener('pointerdown', (event) => { if (event.button === 0) ctx.shell.press(WEB3_SCORE_OVERLAY) })
      markEl.addEventListener('click', () => {
        if (shownScore === null) return
        const payload = { level: shownScore.level, unscored: shownScore.unscored, unprotected: shownScore.unprotected, ...(shownScore.look === undefined ? {} : { look: shownScore.look }) }
        void ctx.shell.act('overlay.toggle', { name: WEB3_SCORE_OVERLAY, anchor: ctx.anchorFor(markEl), payload })
      })
      const permissionsBtn = must(document.querySelector<HTMLButtonElement>('#site-permissions-btn'), '#site-permissions-btn missing')
      sitePermissionsBtn = permissionsBtn

      // The site-info popup's two entry points: the shield opens straight to the Web3 Score page, the key to
      // the main page. Both act on the active tab's own url; a click while there is none, or on one of the
      // shell's own pages, is a no-op -- there is no origin for either page to describe. On the new tab the
      // shield opens the card that says what the score is instead.
      scoreBtn.addEventListener('pointerdown', (event) => {
        if (event.button === 0) ctx.shell.press(ctx.activeTab()?.isNewTab === true ? WEB3_SCORE_OVERLAY : 'web3')
      })
      permissionsBtn.addEventListener('pointerdown', (event) => { if (event.button === 0) ctx.shell.press('main') })
      scoreBtn.addEventListener('click', () => {
        const active = ctx.activeTab()
        if (active?.isNewTab === true) {
          void ctx.shell.act('overlay.toggle', { name: WEB3_SCORE_OVERLAY, anchor: ctx.anchorFor(scoreBtn) })
          return
        }
        if (!hasSite(active)) return
        ctx.shell.openSiteInfo(ctx.anchorFor(scoreBtn), 'web3', active.url)
      })
      permissionsBtn.addEventListener('click', () => {
        const active = ctx.activeTab()
        if (!hasSite(active)) return
        ctx.shell.openSiteInfo(ctx.anchorFor(permissionsBtn), 'main', active.url)
      })
    },
    render: (_state: ShellState, ctx) => {
      const active = ctx.activeTab()
      updateShield(active, ctx)
      updatePermissionsBadge(active, ctx)
    }
  }
}
