// Every overlay the shell can show. A feature adds its OverlayDef here, one
// per line in name order, and its page to src/renderer/overlay/pages.ts.
import { setupSheetOverlay } from '../app-setup/setup-sheet-overlay.js'
import { authSheetOverlay } from '../auth/auth-sheet-real.js'
import { certErrorOverlay } from '../auth/cert-error-overlay.js'
import { certificateOverlay } from '../auth/certificate-real.js'
import { screenSharePickerOverlay } from '../display-capture/picker/picker-real.js'
import { sharingBarOverlay } from '../display-capture/indicators/sharing-bar.js'
import { sandboxNotices } from '../shell/sandbox-notice.js'
import { chooserOverlay } from '../auth/chooser-overlay.js'
import { caretConfirmOverlay } from '../focus/caret-confirm-overlay.js'
import { confirmCoverOverlay } from '../shell/confirm-sheet/confirm-cover-overlay.js'
import { confirmSheetOverlay } from '../shell/confirm-sheet/confirm-sheet-overlay.js'
import { downloadsOverlay, downloadsPeekOverlay } from '../downloads/downloads-overlay.js'
import { extensionsMenuOverlay } from '../extensions/extensions-menu-overlay.js'
import { permissionOverlay } from '../extensions/permission-prompt-overlay.js'
import { findOverlay } from '../find/find-overlay.js'
import { runnerSheetOverlay } from '../integration-host/runner-sheet.js'
import { installBubbleOverlay } from '../page-install/install-bubble-overlay.js'
import { installSheetOverlay } from '../page-install/install-sheet-overlay.js'
import { screenshotOverlay, toastOverlay } from '../page-tools/page-overlays.js'
import { shortcutOverlay } from '../os/shortcut-real.js'
import { httpsWarningOverlay } from '../privacy/https-warning-overlay.js'
import { linkStatusOverlay } from '../link-status/link-status-overlay.js'
import { loadErrorOverlay } from '../sad-tab/load-error-overlay.js'
import { loadingScreenOverlay } from '../loading-screen/loading-screen-overlay.js'
import { qrOverlay } from '../qr/qr-real.js'
import { sadTabOverlay } from '../sad-tab/sad-tab-overlay.js'
import { bookmarkAllTabsOverlay, bookmarkEditOverlay } from '../shell/bookmark-bubble/edit-overlay.js'
import { bookmarkFolderOverlay } from '../shell/bookmarks-bar/folder-overlay.js'
import { passwordFillOverlay, passwordSuggestOverlay } from '../passwords/chooser-overlays.js'
import { passwordSaveOverlay } from '../passwords/password-overlays.js'
import { markCardOverlay } from '../marks/mark-card-overlay.js'
import { menuOverlay } from '../shell/menu-overlay.js'
import { questionOverlay, questionSheetOverlay } from '../shell/question/question-overlay.js'
import { omniboxOverlay } from '../omnibox/omnibox-overlay.js'
import { popupsBlockedOverlay } from '../site-settings/popups-overlay.js'
import { sitePromptOverlay } from '../site-settings/site-prompt-overlay.js'
import { restoreOverlay } from '../session-restore/startup-overlays.js'
import { sidePanelOverlay } from '../side-panel/side-panel-overlay.js'
import { tabGroupOverlay } from '../tab-groups/tab-group-overlay.js'
import { tabSearchOverlay } from '../tab-search/tab-search-overlay.js'
import { web3ScoreOverlay } from '../marks/web3-score-overlay.js'
import type { OverlayDef } from './overlay-types.js'

export const OVERLAYS: readonly OverlayDef[] = [
  setupSheetOverlay,
  authSheetOverlay,
  bookmarkAllTabsOverlay,
  bookmarkEditOverlay,
  bookmarkFolderOverlay,
  caretConfirmOverlay,
  certErrorOverlay,
  certificateOverlay,
  chooserOverlay,
  confirmCoverOverlay,
  confirmSheetOverlay,
  downloadsOverlay,
  downloadsPeekOverlay,
  extensionsMenuOverlay,
  findOverlay,
  httpsWarningOverlay,
  installBubbleOverlay,
  installSheetOverlay,
  linkStatusOverlay,
  loadErrorOverlay,
  loadingScreenOverlay,
  markCardOverlay,
  menuOverlay,
  omniboxOverlay,
  passwordFillOverlay,
  passwordSaveOverlay,
  passwordSuggestOverlay,
  permissionOverlay,
  popupsBlockedOverlay,
  qrOverlay,
  questionOverlay,
  questionSheetOverlay,
  restoreOverlay,
  runnerSheetOverlay,
  sadTabOverlay,
  screenSharePickerOverlay,
  screenshotOverlay,
  sandboxNotices.overlay,
  sharingBarOverlay,
  shortcutOverlay,
  sidePanelOverlay,
  sitePromptOverlay,
  tabGroupOverlay,
  tabSearchOverlay,
  toastOverlay,
  web3ScoreOverlay
]
