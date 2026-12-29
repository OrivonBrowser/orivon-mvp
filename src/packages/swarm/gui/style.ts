// The package's own page's styles, its own copy: rows in a card, a text box, buttons, the lists of batches and uploads, in the colours of the browser's pages (light and dark follow the system). The page's content
// policy allows inline styles and nothing from outside the bundle, so the sheet is part of the document.

export const GUI_STYLE = `
:root { color-scheme: light dark; --panel: #ffffff; --surface: #ebebf1; --border: #d3d3dc; --ink: rgba(0, 0, 0, 0.9); --dim: rgba(0, 0, 0, 0.58); --accent: #4f46e5; --accent-text: #4338ca; --ok-text: #15803d; --warn-text: #b45309; --danger-text: #b91c1c; }
@media (prefers-color-scheme: dark) { :root { --panel: #1e1f24; --surface: #2b2c31; --border: #3b3c42; --ink: #e6e7e8; --dim: #a4a5af; --accent-text: #8b93f8; --ok-text: #4ade80; --warn-text: #fbbf24; --danger-text: #f87171; } }
html { background: transparent; }
body { margin: 0; padding: 0; color: var(--ink); font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; }
main { max-width: 820px; padding: 28px 24px 56px; }
h1 { font-size: 16px; font-weight: 600; margin: 0 0 4px; }
.intro { color: var(--dim); margin: 0 0 14px; }
.card { border: 1px solid var(--border); border-radius: 10px; background: var(--panel); overflow: hidden; }
.row { display: flex; flex-direction: column; align-items: stretch; gap: 10px; padding: 14px 18px; border-top: 1px solid var(--border); }
.row:first-child { border-top: none; }
.row[hidden] { display: none; }
.row-label { font-weight: 500; }
.row-help { margin: 2px 0 0; color: var(--dim); font-size: 13px; max-width: 640px; }
.row-control { display: flex; align-items: flex-start; gap: 12px; }
.text { box-sizing: border-box; width: 100%; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; }
.problem { color: var(--danger-text); font-size: 12.5px; margin: 0; }
.problem:empty { display: none; }
.muted { color: var(--dim); font-size: 13px; }
.btn { padding: 6px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; cursor: pointer; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn.small { padding: 4px 10px; font-size: 13px; }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn:focus-visible { outline: 2px solid var(--accent-text); outline-offset: 2px; }
.storage-node-view { display: grid; gap: 8px; width: 100%; justify-items: start; }
.storage-node-view > .muted { margin: 0; text-align: left; }
.storage-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.storage-batches, .storage-uploads { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; width: 100%; }
.storage-batch, .storage-upload { display: grid; gap: 2px; padding: 8px 12px; border-radius: 8px; background: var(--surface); }
.storage-state { font-weight: 500; color: var(--ink); }
.storage-state.is-ok { color: var(--ok-text); }
.storage-state.is-waiting { color: var(--accent-text); }
.storage-state.is-warn { color: var(--warn-text); }
.storage-state.is-bad { color: var(--danger-text); }
.own-node { display: grid; gap: 12px; width: 100%; justify-items: start; }
.own-node-state, .own-node-message, .own-node-lead { margin: 0; text-align: left; }
.own-node-state { font-weight: 500; }
.own-node-lead { color: var(--dim); font-size: 13px; }
.own-node-field { display: grid; gap: 4px; width: 100%; max-width: 520px; text-align: left; }
.own-node-field label { font-weight: 500; }
.own-node-actions, .own-node-choice { display: flex; gap: 8px; flex-wrap: wrap; }
`
