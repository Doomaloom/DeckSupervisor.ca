# Brainstorming and design demos

For a feature or prompt that needs brainstorming, use this workflow before production implementation.

1. Spawn ten distinct Astra subagents at medium reasoning effort. Give each the prompt and relevant app context. Ask them to propose ideas independently and report back. Run in batches when concurrency is limited.
2. Compare all ten proposals against the user's goals, usability, accessibility and fit with the app. Select the five strongest distinct ideas and briefly explain the choices.
3. Spawn five distinct Astra subagents at low reasoning effort, each building one selected idea. Use an interactive mock frontend that matches the app's layout, styling and navigation so the user can judge the ideas in context. Use fictional data and keep the demos separate from live account or session changes.
4. Combine all five into one easy-to-compare demo. Check the interactions on desktop and mobile, update the preview, and open the demo on the device the user is using. If direct opening is unavailable, provide a working link and say what prevented opening it.
5. Invite the user to choose a direction. Keep implementation issues open until the requested product changes are complete. Use the implementation and review workflow below for the chosen design.

When opening a demo, check `rex client list` for the user's current device. Use `rex -C <client-id> open -v <url>` with the verified private preview URL or a forwarded localhost URL. Confirm the output names the requested device. The Linux host may be running the app while the user is on a MacBook or phone.

# Subagent workflow

For each task or Linear issue, use three distinct Astra subagents in order unless the user requests a different workflow. Independent tasks may run in parallel.

**High usage time** — When the user says it’s high usage time, use Astra subagents at ultra reasoning effort for implementation, independent review, and review resolution. This overrides only the three default effort levels below until the user says high usage time has ended.

1. **Implementation (low reasoning effort)** — Implement the requested changes, test them against the acceptance criteria, and commit focused changes as work progresses.
2. **Independent review (max reasoning effort)** — Review the implementation and tests for correctness, code style, readability, maintainability, and performance. Leave written comments with relevant file references, evidence, and suggested changes. Leave the implementation untouched.
3. **Review resolution (max reasoning effort)** — Independently evaluate each comment against the requirements and code. Address only changes you judge necessary, explain which suggestions you accepted or declined, run the relevant tests, and commit fixes as you go.

Keep review comments and decisions together per task. Use a temporary database if helpful. The coordinating agent verifies the combined changes, reports any remaining issues, and follows the preview and Linear instructions below.

# Local preview

After completing a task, update the running local preview with the finished changes and verify the affected workflow at the same URL the user has open. Include frontend builds, API restarts and database migrations as needed. Preserve the existing preview accounts, sessions and test data. Check the live preview even when isolated tests pass.

If the preview cannot be updated, report what blocked the update and which version is still running. This preference applies to the local preview only.

# Linear

When work on a Linear issue is complete, mark it Done in Linear and verify the status unless the user explicitly asks you to skip the update. Leave unfinished issues open.
