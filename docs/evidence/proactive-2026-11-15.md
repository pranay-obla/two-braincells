# Proactive features: unattended runs on Sun Nov 15, 2026 (during the 48-hour window)

No user messages were sent that day before these posts. Every post below was started by the scheduler, not by me. The Discord text was copied from the test account's DM with the bot. Times are Pacific; the log times are UTC from Cloud Logging (component `a3-router`).

| Discord (PT) | Job | Router log (UTC) | Model calls | Feature shown |
|---|---|---|---|---|
| 12:07 AM | `a3-proactive-alerts` (deadline) | `route_decision cron cloud scheduled_job` 08:07:02 | 1, completed | Proactive alert: deadline within 3 days |
| 8:37 AM | `a3-proactive-alerts` (meeting soon) | 16:37:01 | 5, completed | Proactive alert + Calendar Intelligence (prep from email, conflict) |
| 9:00 AM | `a3-morning-briefing` | 17:00:00 | 5, completed | Morning briefing: events, conflict, free slots, weather, inbox, deadline |
| 12:07 PM | `a3-proactive-alerts` (meeting soon) | 20:07:02 | 7, completed | Proactive alert with meeting context from email |
| 12:37 PM | `a3-proactive-alerts` (meeting soon) | 20:37:01 | 5, completed | Proactive alert, conflict noted |
| 5:01 PM | `a3-eod-recap` | 01:00:01 (Nov 16) | 9, completed | End-of-day recap: work done, decisions pending, tomorrow |

The alert job is a condition watcher. It ran every 15 minutes (:07/:22/:37/:52) and woke the agent only these four times, when `a3-alerts` found a new item. A meeting alert fires on the first check that falls within 60 minutes of the meeting: 9:30 → 8:37, 1:00 → 12:07, 1:30 → 12:37.

Fact checks against the data:

- The calendar overlap 1:00-2:00 PM review vs 1:30-2:30 PM coffee is correct (`test-data/braincell-one-calendar.ics`).
- The weather source is stated as Open-Meteo.
- The recap's "an older reply draft remains unsent" is correct. `a3-mail` logged `draft_created` at 03:23:09Z and 05:52:46Z, and only the second draft was sent (`send_ok` 06:15:19Z).
- One inaccuracy: the recap lists "three meeting alerts" and leaves out the 12:07 AM deadline alert.

## Discord transcript

```
Two Braincells Bot — 12:07 AM
📌 A3 is due Wed Nov 18 — 3 days left.

Two Braincells Bot — 8:37 AM
⏰ Weekly planning starts Sun Nov 15, 9:30 AM Pacific (in 53 minutes).
• No related planning email found from the last 14 days.
• Weekly planning has no overlap. Later today, the 1:00 PM project review overlaps with coffee at 1:30 PM.

Two Braincells Bot — 9:00 AM
🧠🧠 Morning briefing · Sun, Nov 15
Today · 9:30–10:00 AM weekly planning; 1:00–2:00 PM Braincell Router project review; 1:30–2:30 PM coffee with Braincell Two.
⚠️ Conflict: Review and coffee overlap 1:30–2:00 PM. Consider moving coffee.
Free (30+ min): 9:00–9:30 AM, 10:00 AM–1:00 PM, 2:30–8:00 PM.
Weather · Los Angeles: 64°F, partly cloudy (feels 62°F); high 73°F / low 55°F, 0% rain. Source: Open-Meteo.
Inbox · Braincell Two, URGENT: Project review moved to room 204 — asks you to confirm the room change.
Braincell Two, Notes for Sunday's project review — local Gemma is slow when cold; cloud fallback worked; private-task routing remains an open question.
Braincell Two, Reminder: demo dry run Monday 10 AM — bring the routing log export and a held-private-task example.
Braincell Two, Weekend plans? — casual question; no rush.
Heads-up · A3 due Wed Nov 18 (3 days). Confirm room 204 and resolve the review/coffee overlap.

Two Braincells Bot — 12:07 PM
⏰ Project review: Braincell Router starts Sun Nov 15, 1:00 PM Pacific.
Braincell Two says it moved to room 204.
Prep: local Gemma takes ~60 seconds cold; cloud fallback passed the rate-limit test.
Open question: whether private tasks should ever use cloud fallback.
Conflict: Coffee with Braincell Two overlaps from 1:30–2:00 PM.

Two Braincells Bot — 12:37 PM
⏰ Coffee with Braincell Two starts Sun Nov 15, 1:30 PM Pacific. It overlaps the 1:00–2:00 PM Braincell Router project review.
Braincell Two asked about weekend plans; they said there's no rush to reply.
Review notes: local Gemma takes ~60 seconds cold; cloud fallback passed the rate-limit test.
The project review moved to room 204.

Two Braincells Bot — 5:01 PM
🧠🧠 End-of-day recap · Sun, Nov 15
Done today · Morning briefing and three meeting alerts: weekly planning, project review, and coffee. No new drafts logged.
Needs your decision · Braincell Two's URGENT room-204 email is still unread. An older reply draft remains unsent; decide whether to send or discard it. The private-task cloud-fallback question is also open.
Tomorrow · Demo dry run at 10:00 AM—bring the routing-log export and a held-private-task example. Office hours at 4:00 PM. No meetings before 10:00 AM or overlaps shown.
Deadline · A3 due Wed Nov 18, in three days.
```
