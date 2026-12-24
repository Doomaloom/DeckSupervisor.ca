# Subagent workflow

For each task or Linear issue, use three distinct Astra subagents in order unless the user requests a different workflow. Independent tasks may run in parallel.

1. **Implementation (low reasoning effort)** — Implement the requested changes, test them against the acceptance criteria, and commit focused changes as work progresses.
2. **Independent review (max reasoning effort)** — Review the implementation and tests for correctness, code style, readability, maintainability, and performance. Leave written comments with relevant file references, evidence, and suggested changes. Leave the implementation untouched.
3. **Review resolution (max reasoning effort)** — Independently evaluate each comment against the requirements and code. Address only changes you judge necessary, explain which suggestions you accepted or declined, run the relevant tests, and commit fixes as you go.

Keep review comments and decisions together per task. Use a temporary database if helpful. The coordinating agent verifies the combined changes, reports any remaining issues, and follows the preview and Linear instructions below.

# Local preview

After completing a task, update the running local preview with the finished changes and verify the affected workflow at the same URL the user has open. Include frontend builds, API restarts and database migrations as needed. Preserve the existing preview accounts, sessions and test data. Check the live preview even when isolated tests pass.

If the preview cannot be updated, report what blocked the update and which version is still running. This preference applies to the local preview only.

# Linear

When work on a Linear issue is complete, mark it Done in Linear and verify the status unless the user explicitly asks you to skip the update. Leave unfinished issues open.
