// The package's own page's styles, its own copy: rows, sheets, selects and buttons in the colours of the browser's pages (light and dark follow the system). The page's content policy allows inline
// styles and nothing from outside the bundle.

export const GUI_STYLE = `
:root { color-scheme: light dark; --panel: #ffffff; --surface: #ebebf1; --border: #d3d3dc; --ink: rgba(0, 0, 0, 0.9); --dim: rgba(0, 0, 0, 0.58); --accent: #4f46e5; --accent-text: #4338ca; --danger: #dc2626; --danger-text: #b91c1c; --ok: #00a848; --ok-text: #047857; --warn: #c2410c; --warn-text: #9a3412; --radius: 10px; }
@media (prefers-color-scheme: dark) { :root { --panel: #1e1f24; --surface: #2b2c31; --border: #3b3c42; --ink: #e6e7e8; --dim: #a4a5af; --accent-text: #8b93f8; --danger-text: #f87171; --ok-text: #34d399; --warn: #f97316; --warn-text: #fdba74; } }
html { background: transparent; }
body { margin: 0; padding: 0; color: var(--ink); font: 14px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif; }
.models { max-width: 860px; padding: 28px 24px 56px; }
.models [hidden] { display: none !important; }
h1 { font-size: 16px; font-weight: 600; margin: 0 0 4px; }
.blurb { color: var(--dim); margin: 0; }
.muted { color: var(--dim); font-size: 13px; }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.btn { display: inline-block; padding: 6px 14px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; text-decoration: none; cursor: pointer; }
.btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
.btn.small { padding: 4px 10px; font-size: 13px; }
.btn.danger { color: var(--danger-text); }
.btn.danger.armed { background: var(--danger); border-color: var(--danger); color: #fff; }
.btn:disabled { opacity: 0.5; cursor: default; }
.btn:focus-visible, .select:focus-visible, .text:focus-visible, input:focus-visible, .link-btn:focus-visible { outline: 2px solid var(--accent-text); outline-offset: 2px; }
.btn-row { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.link-btn { color: var(--accent-text); justify-self: start; }
.text, .select { box-sizing: border-box; width: 100%; padding: 6px 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface); color: var(--ink); font: inherit; }
.models-add { display: flex; flex-wrap: wrap; gap: 8px; margin: 16px 0 12px; }
.banner { margin-bottom: 14px; padding: 10px 14px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.banner.ok { border-color: var(--ok); color: var(--ok-text); }
.banner.error { border-color: var(--danger); color: var(--danger-text); }
.models-sheet:not(:empty) { margin: 0 0 16px; }
.sheet { display: grid; gap: 12px; padding: 16px 18px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.sheet-title { margin: 0; font-size: 15px; font-weight: 600; }
.sheet-body { display: grid; gap: 10px; max-width: 720px; }
.sheet-body p { margin: 0; }
.plan-title { font-weight: 600; }
.field { display: grid; gap: 4px; max-width: 460px; }
.sheet-message { margin: 0; color: var(--danger-text); font-size: 13px; overflow-wrap: anywhere; }
.sheet-message[role="status"] { color: var(--dim); }
.sheet-message:empty { display: none; }
.empty-state { display: grid; justify-items: center; gap: 4px; padding: 28px 18px; border: 1px dashed var(--border); border-radius: var(--radius); text-align: center; }
.empty-state p { margin: 0; max-width: 520px; }
.rows { list-style: none; margin: 0; padding: 0; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.irow { display: flex; flex-wrap: wrap; align-items: center; column-gap: 12px; row-gap: 8px; padding: 14px 18px; border-top: 1px solid var(--border); }
.irow:first-child { border-top: none; }
.model-lead { display: flex; align-items: center; gap: 4px; width: 76px; flex: none; }
.row-pos { width: 18px; color: var(--dim); font-variant-numeric: tabular-nums; }
.model-moves { display: flex; }
.icon-btn { display: grid; place-items: center; width: 24px; height: 28px; padding: 0; }
.icon { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.model-move.up svg { transform: rotate(180deg); }
.row-tile { display: grid; place-items: center; width: 32px; height: 32px; flex: none; border-radius: 8px; object-fit: contain; }
.row-tile.letter { background: var(--surface); font-weight: 600; }
.model-main { display: grid; flex: 1 1 220px; gap: 1px; min-width: 0; }
.row-name { font-weight: 500; overflow-wrap: anywhere; }
.row-origin { color: var(--dim); font-size: 13px; overflow-wrap: anywhere; }
.model-state { display: grid; flex: 0 1 320px; justify-items: end; gap: 6px; min-width: 0; }
.model-health { display: flex; align-items: baseline; gap: 6px; max-width: 100%; text-align: right; font-size: 13px; overflow-wrap: anywhere; }
.dot { width: 8px; height: 8px; flex: none; border-radius: 50%; background: var(--dim); }
.dot.ok { background: var(--ok); }
.dot.warn { background: var(--warn); }
.dot.danger { background: var(--danger); }
.model-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
.model-ask { flex: 1 1 100%; display: grid; gap: 8px; margin: 0 0 4px 88px; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--danger) 50%, var(--border)); border-radius: var(--radius); background: color-mix(in srgb, var(--danger) 10%, transparent); font-size: 13px; }
.model-ask p { margin: 0; overflow-wrap: anywhere; }
.model-choice { flex: 1 1 100%; display: flex; flex-wrap: wrap; align-items: flex-start; gap: 10px 24px; margin: 0 0 4px 88px; }
.model-choice-field { display: grid; gap: 4px; align-content: start; width: 260px; max-width: 100%; }
.model-choice-field > label { color: var(--dim); font-size: 13px; font-weight: 500; }
.model-choice-note { margin: 0; font-size: 12.5px; overflow-wrap: anywhere; }
.model-choice-note.gone { color: var(--warn-text); }
.model-choice-refusal { flex: 1 1 100%; margin: 0; color: var(--danger-text); font-size: 13px; overflow-wrap: anywhere; }
.models-fallback { margin-top: 22px; padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius); background: var(--panel); }
.check { display: flex; gap: 10px; align-items: flex-start; }
.models-fallback-text { display: grid; gap: 2px; max-width: 640px; }
@media (max-width: 640px) { .model-state { justify-items: start; flex-basis: 100%; } .model-health { text-align: left; } .model-actions, .model-ask, .model-choice { justify-content: flex-start; margin-left: 0; } }
`
