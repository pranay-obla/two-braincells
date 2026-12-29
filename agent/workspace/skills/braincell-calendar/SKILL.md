---
name: braincell-calendar
description: "Read Braincell One's shared test calendar: today's schedule, conflicts, free slots and meeting prep. Read-only."
metadata: { "openclaw": { "emoji": "📅", "requires": { "bins": ["a3-cal-events"] } } }
---

# Braincell calendar

The test calendar belongs to Braincell Two and is shared **read-only** with Braincell One. You
can't create, move or delete events; suggest changes in words instead.

| Task | Command |
| --- | --- |
| Today | `a3-cal-events --today` |
| Tomorrow | `a3-cal-events --tomorrow` |
| Next N days (1-14) | `a3-cal-events --days 3` |
| Explicit window | `a3-cal-events --from 2026-11-15T00:00:00-08:00 --to 2026-11-16T00:00:00-08:00` |

Output is TSV: `ID START END SUMMARY`. A START with only a date is an all-day event.

## Calendar intelligence
- **Conflicts:** two timed events overlap when one starts before the other ends. Name both and
  suggest which to move (prefer moving the less important one, e.g. coffee over a project review).
- **Free slots:** find gaps of 30+ minutes between 9:00 AM and 8:00 PM Pacific (USER.md). Offer up
  to three, each with start and end.
- **Meeting prep:** for an upcoming meeting, search related mail with
  `a3-mail-list --query "<keyword> newer_than:14d"` and give 2-3 bullets of context.
- **Deadlines:** all-day events named "... due" or "deadline": say how many days are left.
- Always show times in Pacific, like "Sun Nov 15, 1:00 PM".
