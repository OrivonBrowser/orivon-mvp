# ADR-0222: The agent's last task joins a bug report only when the person includes it

- **Status:** proposed (draft); accepted with the release of integrations
- **Date:** 2026-11-09
- **Type:** security / product
- **Decided by:** AI recommendation, *provisional*
- **Builds on:** [ADR-0208](ADR-0208-the-ai-intent-agent-is-an-integration-that-reaches-the-world-only-through-codes.md) (the
  agent's reach), [ADR-0204](ADR-0204-a-language-model-is-a-standard-code-the-persons-providers-answer.md) (the model code
  and its call record)

## Decision

The bug report states the AI agent in counts and kinds drawn from fixed word lists: the kind of agent in use, its tasks by
outcome, its model calls by kind of connection, model and outcome with token counts (the model is the id a hosted service lists for it, a public family such as `llama3.1:8b` where the connection is a server of the person's, else `unlisted` or `other`, so a name the person or a caller chose never reaches a report), its calls of codes and its plans by
outcome, and its builds. Words reach a report in one case: the person ticks a box, off for every report, that adds the
built-in agent's latest task (the message, the answer, and each step as a code, a function and an outcome). The text is built
in the main process, redacted like the rest of the report, then quoted line by line (every kind of line break counts as one, and the
other control characters are taken out first) under two marks that say the person included it, cut to a fixed number of bytes, shown in full in the preview that equals what is sent, and carried inside the
report's description. The browser never reads an installed agent's conversation, which lives in that agent's own session, and
the report says so.

The agent keeps a record of what each task did in its panel, built from its own task records in its own session: requests to the
model with tokens, calls as code, function and outcome, plans with the calls they declared and the person's answer. It holds
no word anyone wrote.

The call record of model calls (kept in the main process) follows the person's history setting when that is shorter than its own
30 days.

## Context

Every functionality must be debuggable from the bug report. The agent now reaches the world, so "the agent did something odd"
needs an answer in the report. The report is a privacy boundary: a counts-only section would leave a person who is willing to
share their task with no way to, and a section that always carried words would put a model's output and a person's messages
into every report.

## Alternatives considered

- **Always include the last task.** Rejected: a report would carry the person's words by default; the opt-in is the consent.
- **Counts only, never content.** Rejected: a wrong answer or a wrong choice of tool cannot be debugged from counts. The
  person who is willing to show the task has no other way to.
- **Read the task from the agent's page by running code in its session from the main process.** Rejected: main cannot run
  code in the sealed host, and giving it that power would open a path the sealed session exists to close.
- **Carry the task in a new field of the report.** Not taken now: the report's wire format is the server's, and the privacy
  notices are checked against its fields. A dedicated field needs a change to the server's schema; it is the intended end
  state and waits on that change.

## Reasoning

The agent's hidden page already writes its counts to cookies of its own session for the main process to read; the last task
uses the same channel, written after each change and read only when the box is ticked, so a report that is not ticked reads
none of it. Quoting every line, bounding the bytes, and showing the person exactly what is sent make the inclusion a decision the
person can read before they take it.

## Consequences

- The privacy notices (English and Italian) say the description may hold the task when ticked. The Italian prose for the AI
  agent block lags the English and needs a review.
- The task text is cut to a fixed number of bytes, so a long conversation is shown cut, with its steps kept as far as they fit.
- Carrying the task in the description is *provisional*: a dedicated field of the report schema would let the server tell a
  task from the person's words.

## Reversibility

- **Cost to reverse:** cheap
- **What would make us revisit:** the report server's schema gaining a field for it, or a person reporting that the quoted
  form cannot be told from their own words.
