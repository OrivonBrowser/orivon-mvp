// The buttons' own look. The toolbar page restyles it through `::part()`, which wins over what a shadow tree says.

export const TOOLBAR_STYLE = `
:host { display: flex; flex-direction: row; gap: 5px; }
.action {
  width: 28px; height: 28px; position: relative; padding: 0; border: none; border-radius: 4px; outline: none;
  background-color: transparent; background-position: center; background-repeat: no-repeat; background-size: 70%;
}
.action:hover { background-color: var(--browser-action-hover-bg, rgba(255, 255, 255, 0.3)); }
.action.no-icon::after {
  content: attr(data-letter); text-transform: uppercase; font-size: 0.7rem; background-color: #757575; color: white;
  border-radius: 4px; position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%); width: 80%; height: 80%;
  display: flex; align-items: center; justify-content: center;
}
.badge {
  position: absolute; bottom: 1px; right: 0; height: 12px; max-width: 100%; padding: 0 2px; box-sizing: border-box;
  border-radius: 2px; font-size: 9px; font-weight: 400; line-height: 1.5; white-space: nowrap; overflow: hidden;
  pointer-events: none; box-shadow: 0 0 1px 1px var(--browser-action-badge-outline, #444);
}
`
