# Calendar (Barry bag)

Google Calendar management — list and query events from Google Calendar.

## Tools

- `list_calendars` — list every calendar on this account (id, name, access role, primary flag) — use this to find a calendar's id before calling list_events on it. Added specifically to make a secondary calendar (e.g. one a PagerDuty schedule sync writes its own events into) discoverable rather than requiring a guessed id.
- `list_events` — list events from a Google Calendar with filtering by time range, search terms, and pagination. Reads ONE calendar per call (default `primary`, or `GOOGLE_CALENDAR_ID`/a caller-supplied `calendarId`) — use `list_calendars` first if you don't already know the id.
- `status` — check Google Calendar connection and configuration status
