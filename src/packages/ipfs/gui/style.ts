// The package's own page's styles, its own copy: rows in a card, a switch, a text box, in the colours of the browser's pages (light and dark follow the system). The page's content policy allows inline
// styles and nothing from outside the bundle, so the sheet is part of the document.

export const GUI_STYLE = `
:root { color-scheme: light dark; --panel: #ffffff; --surface: #ebebf1; --border: #d3d3dc; --ink: rgba(0, 0, 0, 0.9); --dim: rgba(0, 0, 0, 0.58); --off: rgba(0, 0, 0, 0.38); --accent: #4f46e5; --accent-text: #4338ca; --danger-text: #b91c1c; }
@media (prefers-color-scheme: dark) { :root { --panel: #1e1f24; --surface: #2b2c31; --border: #3b3c42; --ink: #e6e7e8; --dim: #a4a5af; --off: #6b7280; --accent-text: #8b93f8; --danger-text: #f87171; } }
html { background: transparent; }
body { margin: 0; padding: 0; color: var(--ink); font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; }
main { max-width: 820px; padding: 28px 24px 56px; }
h1 { font-size: 16px; font-weight: 600; margin: 0 0 4px; }
.intro { color: var(--dim); margin: 0 0 14px; }
.card { border: 1px solid var(--border); border-radius: 10px; background: var(--panel); overflow: hidden; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 24px; padding: 14px 18px; border-top: 1px solid var(--border); }
.row:first-child { border-top: none; }
.row-text { min-width: 0; flex: 1 1 auto; }
.row-label { font-weight: 500; }
.row-help { margin: 2px 0 0; color: var(--dim); font-size: 13px; max-width: 520px; }
.row-control { display: flex; align-items: center; gap: 12px; flex: none; max-width: 55%; }
.row:has(.pinning) { flex-direction: column; align-items: stretch; }
.row:has(.pinning) .row-control { max-width: none; }
.text-control { display: grid; gap: 6px; width: 340px; }
.text { box-sizing: border-box; width: 100%; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; }
.text[aria-invalid="true"] { border-color: var(--danger-text); }
.problem { color: var(--danger-text); font-size: 12.5px; margin: 0; }
.problem:empty { display: none; }
.muted { color: var(--dim); font-size: 13px; }
h2 { font-size: 16px; font-weight: 600; margin: 28px 0 4px; }
.pinning { width: 100%; }
.pinning-form, .pinning-connected { display: grid; gap: 12px; width: 100%; max-width: 560px; justify-items: start; }
.pinning-form[hidden], .pinning-connected[hidden] { display: none; }
.field { display: grid; gap: 4px; width: 100%; }
.actions { display: flex; align-items: center; gap: 12px; }
.pinning-host { margin: 0; color: var(--accent-text); font-weight: 500; }
.pinning-connected > .muted { margin: 0; text-align: left; }
.btn { padding: 6px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; cursor: pointer; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn.small { padding: 4px 10px; font-size: 13px; }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn:focus-visible { outline: 2px solid var(--accent-text); outline-offset: 2px; }
.switch { position: relative; display: inline-block; width: 38px; height: 22px; flex: none; }
.switch input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.switch .track { position: absolute; inset: 0; border: 1px solid var(--border); border-radius: 11px; background: var(--surface); transition: background-color 0.15s, border-color 0.15s; pointer-events: none; }
.switch .track::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: var(--off); transition: transform 0.15s, background-color 0.15s; }
.switch input:checked + .track { background: var(--accent); border-color: var(--accent); }
.switch input:checked + .track::after { background: #fff; transform: translateX(16px); }
.switch input:focus-visible + .track { outline: 2px solid var(--accent-text); outline-offset: 2px; }
.switch input:disabled { cursor: default; }
.switch:has(input:disabled) { opacity: 0.5; }
@media (prefers-reduced-motion: reduce) { .switch .track, .switch .track::after { transition: none; } }
`
