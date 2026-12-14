import { z } from "zod";
import { Workflow, activitiesFrom } from "@barry-rocks/sdk/workflows";
import type * as activities from "./activities.js";

const activity = activitiesFrom<typeof activities>();

export const dailyPrep = Workflow({
  name: "daily-prep",
  description:
    "Fetch Google Calendar events for a day and generate a structured daily brief with conflicts, prep items, and focus blocks.",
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
    focus: z.string().optional().describe("Optional priorities or goals for the day"),
  }),
  output: z.object({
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
  }),
  uses: ["fetch-events", "prep-day"],
  slashCommand: true,
  *run(input) {
    const fetched = yield* activity("fetch-events", {
      ...(input.date !== undefined ? { date: input.date } : {}),
      ...(input.timeMin !== undefined ? { timeMin: input.timeMin } : {}),
      ...(input.timeMax !== undefined ? { timeMax: input.timeMax } : {}),
      ...(input.calendarId !== undefined ? { calendarId: input.calendarId } : {}),
      ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
      ...(input.maxResults !== undefined ? { maxResults: input.maxResults } : {}),
    });

    return yield* activity("prep-day", {
      calendar_id: fetched.calendar_id,
      time_zone: fetched.time_zone,
      time_min: fetched.time_min,
      time_max: fetched.time_max,
      events: fetched.events,
      ...(input.focus !== undefined ? { focus: input.focus } : {}),
    });
  },
});
