import { z } from "zod";
import { Activity, ActivityFailure } from "@barry-rocks/sdk/workflows";

export const CalendarAttendeeSchema = z.object({
  email: z.string(),
  display_name: z.string().nullable(),
  response_status: z.string().nullable(),
  self: z.boolean(),
});

export const CalendarEventSchema = z.object({
  id: z.string(),
  summary: z.string(),
  start: z.string(),
  end: z.string(),
  all_day: z.boolean(),
  location: z.string().nullable(),
  description: z.string().nullable(),
  status: z.string().nullable(),
  attendees: z.array(CalendarAttendeeSchema),
  html_link: z.string().nullable(),
});

export const DailyPrepResultSchema = z.object({
  schedule_summary: z.string(),
  conflicts: z.array(
    z.object({
      window: z.string(),
      events: z.array(z.string()),
      recommendation: z.string(),
    }),
  ),
  prep_items: z.array(
    z.object({
      event: z.string(),
      start: z.string(),
      action: z.string(),
    }),
  ),
  focus_blocks: z.array(
    z.object({
      start: z.string(),
      end: z.string(),
      duration_minutes: z.number().int().nonnegative(),
      suggestion: z.string(),
    }),
  ),
  summary: z.string(),
});

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function resolveDayBounds(dateStr?: string): { timeMin: string; timeMax: string } {
  const day = dateStr ?? new Date().toISOString().slice(0, 10);
  const start = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime())) {
    throw new ActivityFailure(`Invalid date: ${day} (expected YYYY-MM-DD)`, "InvalidInput");
  }
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return {
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
  };
}

export const fetchEvents = Activity({
  name: "fetch-events",
  description: "Deterministically fetch Google Calendar events for a day or RFC3339 time window",
  input: z.object({
    date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .describe("Target date in YYYY-MM-DD (defaults to today in UTC when timeMin/timeMax are omitted)"),
    timeMin: z.string().optional().describe("Inclusive RFC3339 lower bound for event start time"),
    timeMax: z.string().optional().describe("Exclusive RFC3339 upper bound for event start time"),
    calendarId: z.string().optional().describe("Calendar ID (defaults to 'primary')"),
    timeZone: z.string().optional().describe("IANA time zone (e.g. 'America/Los_Angeles')"),
    maxResults: z.number().int().min(1).max(250).optional().describe("Maximum events to fetch (default: 50)"),
  }),
  output: z.object({
    calendar_id: z.string(),
    time_zone: z.string().nullable(),
    time_min: z.string(),
    time_max: z.string(),
    events: z.array(CalendarEventSchema),
  }),
  effect: "repeatable",
  timeout: "2m",
  requires: { tools: ["calendar:list_events"] },
  run: async (input, context) => {
    const calendarTools = context.tools.calendar;
    if (!calendarTools || typeof calendarTools.list_events !== "function") {
      throw new ActivityFailure("calendar:list_events is not available", "ToolsUnavailable");
    }

    const fallbackBounds = resolveDayBounds(input.date);
    const timeMin = input.timeMin ?? fallbackBounds.timeMin;
    const timeMax = input.timeMax ?? fallbackBounds.timeMax;

    const raw = (await calendarTools.list_events({
      ...(input.calendarId ? { calendarId: input.calendarId } : {}),
      timeMin,
      timeMax,
      singleEvents: true,
      orderBy: "startTime",
      maxResults: input.maxResults ?? 50,
      ...(input.timeZone ? { timeZone: input.timeZone } : {}),
    })) as {
      calendarId?: string;
      timeZone?: string;
      items?: Array<Record<string, unknown>>;
    };

    const items = Array.isArray(raw?.items) ? raw.items : [];
    const events: Array<z.infer<typeof CalendarEventSchema>> = items.map((item) => {
      const startObj = (item.start ?? {}) as Record<string, unknown>;
      const endObj = (item.end ?? {}) as Record<string, unknown>;
      const allDay = typeof startObj.date === "string" && typeof startObj.dateTime !== "string";
      const attendeesRaw = Array.isArray(item.attendees) ? (item.attendees as Array<Record<string, unknown>>) : [];

      return {
        id: asString(item.id),
        summary: asString(item.summary, "(no title)"),
        start: asString(startObj.dateTime, asString(startObj.date)),
        end: asString(endObj.dateTime, asString(endObj.date)),
        all_day: allDay,
        location: asNullableString(item.location),
        description: asNullableString(item.description),
        status: asNullableString(item.status),
        attendees: attendeesRaw.map((a) => ({
          email: asString(a.email),
          display_name: asNullableString(a.displayName),
          response_status: asNullableString(a.responseStatus),
          self: a.self === true,
        })),
        html_link: asNullableString(item.htmlLink),
      };
    });

    return {
      calendar_id: asString(raw?.calendarId, input.calendarId ?? "primary"),
      time_zone: asNullableString(raw?.timeZone) ?? input.timeZone ?? null,
      time_min: timeMin,
      time_max: timeMax,
      events,
    };
  },
});

export const prepDay = Activity({
  name: "prep-day",
  description: "Analyze fetched calendar events to produce a schedule summary, conflicts, prep items, and focus blocks",
  input: z.object({
    calendar_id: z.string(),
    time_zone: z.string().nullable(),
    time_min: z.string(),
    time_max: z.string(),
    events: z.array(CalendarEventSchema),
    focus: z.string().optional().describe("Optional focus areas or priorities for the day"),
  }),
  output: DailyPrepResultSchema,
  effect: "repeatable",
  timeout: "10m",
  agent: {
    instructions: "./briefs/prep-day.md",
  },
});
