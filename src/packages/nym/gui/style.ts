// The package's page's styles: rows in a card, in the colours of the browser's pages (light and dark follow the system). The page's content
// policy allows inline styles and nothing from outside the bundle, so the sheet is part of the document.

export const GUI_STYLE = `
:root { color-scheme: light dark; --panel: #ffffff; --surface: #ebebf1; --border: #d3d3dc; --ink: rgba(0, 0, 0, 0.9); --dim: rgba(0, 0, 0, 0.58); --accent: #4f46e5; --accent-text: #4338ca; --danger-text: #b91c1c; }
@media (prefers-color-scheme: dark) { :root { --panel: #1e1f24; --surface: #2b2c31; --border: #3b3c42; --ink: #e6e7e8; --dim: #a4a5af; --accent-text: #8b93f8; --danger-text: #f87171; } }
html { background: transparent; }
body { margin: 0; color: var(--ink); font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; }
main { max-width: 820px; padding: 28px 24px 56px; }
h1 { font-size: 16px; font-weight: 600; margin: 0 0 4px; }
.intro { color: var(--dim); margin: 0 0 14px; }
.card { border: 1px solid var(--border); border-radius: 10px; background: var(--panel); overflow: hidden; }
.row { display: flex; flex-direction: column; gap: 10px; padding: 14px 18px; border-top: 1px solid var(--border); }
.row:first-child { border-top: none; }
.row-label { font-weight: 500; }
.row-help { margin: 2px 0 0; color: var(--dim); font-size: 13px; max-width: 640px; }
.value { margin: 0; font-weight: 500; }
.reason { margin: 0; color: var(--dim); font-size: 13px; }
.problem { color: var(--danger-text); font-size: 12.5px; margin: 0; }
.reason:empty, .problem:empty { display: none; }
.choice { display: flex; gap: 8px; flex-wrap: wrap; }
.btn { padding: 6px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; cursor: pointer; }
.btn[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn:focus-visible { outline: 2px solid var(--accent-text); outline-offset: 2px; }
`
