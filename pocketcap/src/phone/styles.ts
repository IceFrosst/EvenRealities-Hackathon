/**
 * Scoped styles for the phone setup/review UI. Same palette as the G2 shell (deep green
 * ground, phosphor-green text, green rules) plus two semantic colours: amber = waiting,
 * coral = failed / over limit. Everything is scoped under `.pc-phone`.
 */
export const PHONE_STYLE_ID = 'pocketcap-phone-styles';

export const PHONE_CSS = `
.pc-phone {
  --pc-ground: #0b0f0c;
  --pc-panel: #0f1a12;
  --pc-text: #d7f5dc;
  --pc-muted: #9cc7a5;
  --pc-rule: #2d6a3e;
  --pc-control: #142819;
  --pc-control-hover: #1c3923;
  --pc-lens: #7dff9b;
  --pc-pending: #ffd37a;
  --pc-fail: #ff9f8f;
  --pc-ok: #8ff0a4;
  box-sizing: border-box;
  width: 100%;
  max-width: 620px;
  margin: 0 auto;
  color: var(--pc-text);
  font-family: ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  font-size: 15px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}
.pc-phone *, .pc-phone *::before, .pc-phone *::after { box-sizing: border-box; }
.pc-phone [hidden] { display: none !important; }
.pc-phone h1 { font-size: 20px; margin: 0; font-weight: 700; }
.pc-phone h2 { font-size: 16px; margin: 0; font-weight: 650; }
.pc-phone h3 { font-size: 15px; margin: 0; font-weight: 650; }
.pc-phone p { margin: 0; }
.pc-phone .pc-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; }
.pc-phone .pc-sub { color: var(--pc-muted); font-size: 14px; }
.pc-phone .pc-banner {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px; letter-spacing: 0.06em; color: var(--pc-muted);
}
.pc-phone .pc-harness {
  border-left: 3px solid var(--pc-pending); padding: 6px 10px; color: var(--pc-pending); font-size: 14px;
  background: rgba(255, 211, 122, 0.06);
}
.pc-phone details.pc-limits { border: 1px solid var(--pc-rule); border-radius: 8px; padding: 8px 12px; }
.pc-phone details.pc-limits summary { cursor: pointer; font-weight: 600; min-height: 44px; display: list-item; }
.pc-phone details.pc-limits ul { margin: 6px 0 2px; padding-left: 18px; color: var(--pc-muted); font-size: 14px; }
.pc-phone details.pc-limits li + li { margin-top: 4px; }
.pc-phone section.pc-section {
  border-top: 1px solid var(--pc-rule);
  padding-top: 12px;
  display: flex; flex-direction: column; gap: 10px; min-width: 0;
}
.pc-phone .pc-note { color: var(--pc-muted); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-money { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pc-phone .pc-big { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
.pc-phone form, .pc-phone .pc-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; min-width: 0; }
.pc-phone form.pc-stack { flex-direction: column; align-items: stretch; }
.pc-phone form.pc-stack > button { align-self: flex-start; }
.pc-phone label.pc-field { display: flex; flex-direction: column; gap: 4px; flex: 1 1 140px; min-width: 0; font-size: 13px; color: var(--pc-muted); }
.pc-phone input, .pc-phone select {
  width: 100%; min-width: 0; min-height: 44px; font-size: 16px; padding: 8px 10px;
  background: #0b1a0e; color: var(--pc-text); border: 1px solid var(--pc-rule); border-radius: 6px;
  font-family: inherit;
}
.pc-phone input[readonly] { color: var(--pc-muted); border-style: dashed; }
.pc-phone button {
  min-height: 44px; padding: 8px 14px; font-size: 15px; font-family: inherit;
  background: var(--pc-control); color: #b8f2c2; border: 1px solid var(--pc-rule); border-radius: 6px;
  cursor: pointer; max-width: 100%; white-space: normal; overflow-wrap: anywhere;
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.pc-phone button:active { background: var(--pc-control-hover); }
.pc-phone button:hover { background: var(--pc-control-hover); }
.pc-phone button.pc-primary { background: #1f5a2f; color: #eafff0; border-color: #4fae66; font-weight: 650; }
.pc-phone button.pc-primary:hover { background: #26703a; }
.pc-phone button.pc-quiet { background: transparent; }
.pc-phone button[aria-disabled='true'] { opacity: 1; color: #aebdb3; cursor: not-allowed; }
.pc-phone :focus-visible { outline: 2px solid var(--pc-lens); outline-offset: 2px; }
.pc-phone [data-op-state='PENDING'] { color: var(--pc-pending); }
.pc-phone [data-op-state='FAILED'] { color: var(--pc-fail); }
.pc-phone [data-op-state='DONE'] { color: var(--pc-ok); }
.pc-phone .pc-status { font-size: 14px; min-height: 0; overflow-wrap: anywhere; }
.pc-phone .pc-status:empty { display: none; }
.pc-phone .pc-error { color: var(--pc-fail); font-size: 14px; overflow-wrap: anywhere; }
.pc-phone .pc-error:empty { display: none; }

/* Cash consent card: the one emphasised element on the screen. */
.pc-phone .pc-consent { border: 1px solid var(--pc-rule); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 8px; background: var(--pc-panel); }
.pc-phone .pc-consent[data-step='EDIT'] { display: none; }
.pc-phone .pc-consent[data-step='PREVIEW'], .pc-phone .pc-consent[data-step='CONFIRM_PENDING'] { border-color: #4fae66; border-width: 2px; }
.pc-phone .pc-consent[data-step='PREVIEW_PENDING'], .pc-phone .pc-consent[data-step='CONFIRM_PENDING'] { border-color: var(--pc-pending); }
.pc-phone .pc-consent h3 { font-size: 18px; outline-offset: 4px; }
.pc-phone .pc-consent .pc-change { font-variant-numeric: tabular-nums; }

.pc-phone ul.pc-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.pc-phone ul.pc-list > li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; padding: 8px 0; border-bottom: 1px solid rgba(45, 106, 62, 0.45); min-width: 0; }
.pc-phone ul.pc-list > li:last-child { border-bottom: 0; }
.pc-phone .pc-item { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1 1 140px; }
.pc-phone .pc-item-title { font-weight: 600; overflow-wrap: anywhere; }
.pc-phone .pc-item-meta { color: var(--pc-muted); font-size: 13px; overflow-wrap: anywhere; }
.pc-phone .pc-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.pc-phone .pc-tag { font-size: 13px; color: var(--pc-muted); }
.pc-phone li[data-state='SUGGESTED'] .pc-tag { color: var(--pc-pending); }
.pc-phone li[data-status='UNDONE'] .pc-item-title { text-decoration: line-through; color: var(--pc-muted); }
.pc-phone .pc-empty { color: var(--pc-muted); font-size: 14px; }

.pc-phone li[data-decision] { border-left: 3px solid var(--decision, #80978a); padding-left: 10px; }
.pc-phone li[data-decision] .pc-tag { color: var(--decision, #acbdb1); }
/* Monthly summary: one horizontal bar per category, measured against its own limit. */
.pc-phone .pc-bars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.pc-phone .pc-bar-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 10px; font-size: 14px; }
.pc-phone .pc-bar-track { height: 8px; border-radius: 4px; background: #13261a; overflow: hidden; margin-top: 4px; }
.pc-phone .pc-bar-fill { height: 100%; background: #4fae66; }
.pc-phone li[data-over='true'] .pc-bar-fill { background: var(--pc-fail); }
.pc-phone li[data-over='true'] .pc-over { color: var(--pc-fail); }

@media (max-width: 480px) {
  .pc-phone { font-size: 15px; gap: 12px; }
  .pc-phone .pc-actions.pc-wide { width: 100%; }
  .pc-phone .pc-actions.pc-wide button { flex: 1 1 auto; }
}
`;
