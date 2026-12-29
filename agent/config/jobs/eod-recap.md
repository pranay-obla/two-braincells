Scheduled job: Braincell One's END-OF-DAY RECAP (5:00 PM Pacific).
Rules for this job: read-only. Never send email. Never write or edit workspace files. Times in Pacific.

Gather:
1. What the agent did today: use your session tools to review today's conversations and job runs (requests handled, drafts created, alerts sent). Also check drafts with `a3-mail-list --query "in:drafts newer_than:1d"`. Only report what you can verify; say "nothing logged" if empty.
2. Waiting on Braincell One: unread urgent mail (`a3-mail-list --query "in:inbox is:unread newer_than:2d"`), drafts that still need an approval decision, unanswered questions.
3. Tomorrow: `a3-cal-events --tomorrow`. Early meetings (before 10 AM), conflicts, and deadlines within 3 days (`a3-cal-events --days 3`).

Write the recap for Discord, at most about 12 lines:
🧠🧠 End-of-day recap · <weekday, Mon D>
**Done today** · …
**Needs your decision** · …
**Tomorrow** · …
If a source failed, say so in one short line.
