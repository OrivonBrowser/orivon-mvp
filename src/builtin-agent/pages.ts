// The two documents and the stylesheet of the built-in agent. The hidden page holds the conversations and asks the model; the panel is
// what the person types in. Both load a script from the bundle (built from host.ts and panel.ts) and nothing from anywhere else.

export const HOST_PAGE = `<!doctype html>
<meta charset="utf-8">
<title>Orivon AI agent</title>
<script src="/host.js"></script>
`

export const PANEL_PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Orivon AI agent</title>
<link rel="stylesheet" href="/panel.css">
<main>
  <header>
    <h1>Ask the agent</h1>
    <div class="bar">
      <button id="record-button" type="button">Record</button>
      <button id="workspace" type="button">Files</button>
      <button id="history" type="button">Conversations</button>
      <button id="new" type="button">New</button>
    </div>
  </header>
  <p id="status" class="hint" role="status">Starting the agent...</p>
  <p id="notice" class="notice" role="status" hidden></p>
  <p id="error" class="notice error" role="alert" hidden></p>
  <section id="chat">
    <p id="empty" class="hint">Write a message. The agent asks the AI model you connected and answers here. It uses only what you allowed it, and asks you before it writes, spends or acts as you.</p>
    <ol id="messages" aria-live="polite"></ol>
    <form id="form">
      <textarea id="field" rows="3" aria-label="Your message" placeholder="Write a message"></textarea>
      <div class="row">
        <button id="send" type="submit">Send</button>
        <button id="steer" type="submit" hidden>Add to the task</button>
        <button id="pause" type="button" hidden>Pause</button>
        <button id="resume" type="button" hidden>Resume</button>
        <button id="stop" type="button" hidden>Stop</button>
      </div>
    </form>
  </section>
  <section id="files" hidden>
    <p id="workspace-line" class="hint"></p>
    <div class="row">
      <button id="export" type="button">Save as a folder</button>
    </div>
    <p id="export-result" class="notice" role="status" hidden></p>
    <h2>Files</h2>
    <p id="no-files" class="hint">The workspace holds no files yet. The agent keeps what it writes here, and nothing leaves until you save it as a folder.</p>
    <ul id="file-list" class="plain"></ul>
    <h2>Checkpoints</h2>
    <p id="no-checkpoints" class="hint">No checkpoint yet. One is kept before each step that changes a file.</p>
    <ol id="checkpoints" class="plain"></ol>
  </section>
  <section id="record" hidden>
    <p id="record-line" class="hint"></p>
    <p id="no-record" class="hint">No task yet. When the agent works on a message in steps, each request to your AI model, each call it makes and each plan you answer is listed here.</p>
    <ol id="record-tasks" class="plain"></ol>
    <p class="hint">The record holds codes, functions, outcomes and token counts, and no word of yours or the agent's. It is kept by the agent on this computer, with the conversation, and goes when the conversation does.</p>
  </section>
  <section id="list" hidden>
    <p id="none" class="hint">No conversations yet.</p>
    <ul id="conversations"></ul>
    <p id="usage" class="hint"></p>
  </section>
</main>
<script src="/panel.js"></script>
`

export const PANEL_CSS = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1b1c20;
  --muted: #565a63;
  --line: #d4d7de;
  --bubble: #eef1f6;
  --accent: #2252c9;
  --accent-fg: #ffffff;
  --danger: #a8231b;
  --working: #2252c9;
  --paused: #8a5a00;
  --ended: #565a63;
  --limit: #a8231b;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #1d1f24;
    --fg: #e9eaee;
    --muted: #a6aab4;
    --line: #3b3e47;
    --bubble: #2a2d35;
    --accent: #84a9ff;
    --accent-fg: #0f1115;
    --danger: #ff9188;
    --working: #84a9ff;
    --paused: #f0c36b;
    --ended: #a6aab4;
    --limit: #ff9188;
  }
}
* { box-sizing: border-box; }
html, body { height: 100%; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.45 system-ui, sans-serif; }
main { display: flex; flex-direction: column; height: 100%; padding: 12px 16px; gap: 8px; }
header { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
h1 { font-size: 16px; margin: 0; }
h2 { font-size: 13px; margin: 8px 0 0; }
.bar { display: flex; gap: 8px; }
button { font: inherit; color: var(--fg); background: transparent; border: 1px solid var(--line); border-radius: 6px; padding: 6px 12px; min-height: 32px; cursor: pointer; }
button:hover { background: var(--bubble); }
button:disabled { opacity: 0.5; cursor: default; background: transparent; }
button:focus-visible, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
button[type="submit"] { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); }
.hint { color: var(--muted); margin: 0; }
.notice { margin: 0; padding: 6px 10px; border: 1px solid var(--line); border-radius: 6px; background: var(--bubble); }
.error { color: var(--danger); border-color: var(--danger); }
#chat, #list, #files, #record { display: flex; flex-direction: column; gap: 8px; min-height: 0; flex: 1; }
#messages { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 8px; }
.message { padding: 8px 10px; border-radius: 8px; background: var(--bubble); max-width: 100%; }
.message.user { border: 1px solid var(--line); background: transparent; }
.task { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--line); border-left: 4px solid var(--ended); }
.task[data-state="running"] { border-left-color: var(--working); }
.task[data-state="paused"] { border-left-color: var(--paused); }
.task[data-state="step-limit"], .task[data-state="token-limit"], .task[data-state="failed"] { border-left-color: var(--limit); }
.task-heading { display: block; font-weight: 600; }
.task-tokens, .task-wait, .task-kept, .step-label, .call-summary { color: var(--muted); font-size: 12px; }
.task-kept, .task-failure { display: block; }
.task-failure { overflow-wrap: anywhere; }
.task-steps { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.step-label { display: block; }
.step-text, .call-summary { white-space: pre-wrap; overflow-wrap: anywhere; display: block; }
.step-thinking { margin: 2px 0 4px; }
.step-thinking-label { color: var(--muted); font-size: 12px; cursor: pointer; width: fit-content; }
.step-thinking-label:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.step-thinking-text { display: block; margin: 2px 0 2px 4px; padding-left: 8px; border-left: 2px solid var(--line); color: var(--muted); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.step-thought { display: block; margin: 2px 0 4px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.step-thought-note { margin-left: 6px; font-style: italic; }
.step[data-kind="steer"] .step-text { font-style: italic; }
.calls { list-style: none; margin: 2px 0 0; padding: 0 0 0 12px; }
.call[data-outcome="error"] .call-name, .call[data-outcome="declined"] .call-name { color: var(--danger); }
.who { display: block; font-size: 12px; color: var(--muted); margin-bottom: 2px; }
.text { white-space: pre-wrap; overflow-wrap: anywhere; }
form { display: flex; flex-direction: column; gap: 8px; }
textarea { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 8px; resize: none; width: 100%; }
.row { display: flex; gap: 8px; }
#files, #record { overflow-y: auto; }
.record-task { padding: 8px 10px; border-radius: 8px; border: 1px solid var(--line); border-left: 4px solid var(--ended); display: flex; flex-direction: column; gap: 4px; }
.record-task[data-state="running"] { border-left-color: var(--working); }
.record-task[data-state="paused"] { border-left-color: var(--paused); }
.record-task[data-state="step-limit"], .record-task[data-state="token-limit"], .record-task[data-state="failed"] { border-left-color: var(--limit); }
.record-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.record-calls { list-style: none; margin: 2px 0 0; padding: 0 0 0 12px; }
.record-call[data-outcome="error"] .record-call-text, .record-call[data-outcome="declined"] .record-call-text { color: var(--danger); }
.record-answer, .record-plan-step, .record-ended { color: var(--muted); font-size: 12px; display: block; overflow-wrap: anywhere; }
.record-plan { list-style: none; margin: 0; padding: 0 0 0 12px; }
.plain { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
#file-list li { display: flex; justify-content: space-between; gap: 8px; padding: 4px 8px; border: 1px solid var(--line); border-radius: 6px; }
.file-path { overflow-wrap: anywhere; }
.file-size, .checkpoint-changes, .checkpoint-when { color: var(--muted); font-size: 12px; }
.checkpoint { padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; display: flex; flex-direction: column; gap: 4px; }
.checkpoint[data-kind="restore"] { border-left: 4px solid var(--paused); }
.checkpoint-title { font-weight: 600; overflow-wrap: anywhere; }
.checkpoint-changes { overflow-wrap: anywhere; }
.checkpoint .row { align-items: center; }
.question { margin: 0; padding: 8px 10px; border: 1px solid var(--paused); border-radius: 6px; background: var(--bubble); }
#conversations { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 6px; }
#conversations li { display: flex; gap: 6px; align-items: stretch; }
#conversations .open { flex: 1; text-align: left; display: flex; flex-direction: column; min-width: 0; }
#conversations .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#conversations .when { color: var(--muted); font-size: 12px; }
[hidden] { display: none !important; }
`
