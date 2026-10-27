// The per-window tab ceiling, apart from tab-view.ts so popups.ts can read it without importing the tab graph.

/** tabs.ts's own tab-count ceiling: an unbounded window.open() flood (an
 * ad/popunder pattern, not hypothetical) would otherwise mint unlimited
 * WebContentsViews -- each its own renderer process -- until the machine
 * OOMs. Refusing beyond this ceiling is far cheaper than crashing the
 * whole browser; no legitimate manual use opens anywhere near 100 tabs. */
export const MAX_TABS = 100
