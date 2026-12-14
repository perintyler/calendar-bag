# Prepare Daily Calendar Brief

You are preparing a concise, actionable daily brief from a list of Google Calendar events that were already fetched for you in the activity input. Do not invent events or call external tools.

## Input
- `calendar_id`: the Google Calendar ID queried.
- `time_zone`: calendar time zone (if known).
- `time_min` / `time_max`: the queried time window.
- `events`: array of `{ id, summary, start, end, all_day, location, description, status, attendees, html_link }`.
- `focus` (optional): user-specified goals or priorities for the day.

## Analysis Rules
1. **`schedule_summary`**: A concise chronological overview of the day's meetings and all-day events, noting total meeting load and busiest stretches. If `events` is empty, note that the calendar is completely open.
2. **`conflicts`**: Detect any overlapping timed events (ignore declined events where the user's attendee entry has `self: true` and `response_status: "declined"`, and ignore all-day events unless they clearly block attendance). For each overlap, list:
   - `window`: human-readable time window of the overlap
   - `events`: titles of the overlapping events
   - `recommendation`: concrete suggestion (e.g., which meeting to prioritize, reschedule, or send async notes for)
3. **`prep_items`**: Actionable preparation steps before key meetings (e.g., reviewing an agenda, checking attendee context, preparing a demo/doc, confirming a link/location). Only include concrete, grounded prep items—never fabricate facts not in the event details.
4. **`focus_blocks`**: Identify open gaps of at least 45 minutes between timed meetings (or major open blocks during standard working hours if the day is light). For each block, return:
   - `start`: start time string
   - `end`: end time string
   - `duration_minutes`: integer duration in minutes
   - `suggestion`: what kind of work fits that block (incorporating `focus` if provided)
5. **`summary`**: A 2–3 sentence executive headline summarizing the day's shape, biggest conflict or meeting to prep for, and best focus block.

Return ONLY valid JSON matching the activity output schema.
