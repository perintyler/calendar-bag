import { Barry } from "@barry-rocks/sdk";
import { type ToolContext } from "@barry-rocks/sdk/tools";
import { defineTool } from "@barry-rocks/sdk/tools";
import { z } from "zod";
import { google, calendar_v3 } from "googleapis";
import type { OAuth2Client } from "google-auth-library";

// GOOGLE_CLIENT_ID/SECRET and GOOGLE_REFRESH_TOKEN are OAuth secrets resolved
// per-profile from the bag SDK accessor (see manifest). GOOGLE_CALENDAR_ID is config
// and stays in process.env.
const GOOGLE_SECRETS = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"];

async function getOAuthClient(context?: ToolContext): Promise<{ client: OAuth2Client | null; missing: string[] }> {
  const missing: string[] = [];
  const clientId = (await Barry.bag("calendar").secret("GOOGLE_CLIENT_ID"));
  const clientSecret = (await Barry.bag("calendar").secret("GOOGLE_CLIENT_SECRET"));
  const refreshToken = (await Barry.bag("calendar").secret("GOOGLE_REFRESH_TOKEN"));

  if (!clientId) missing.push("GOOGLE_CLIENT_ID");
  if (!clientSecret) missing.push("GOOGLE_CLIENT_SECRET");
  if (!refreshToken) missing.push("GOOGLE_REFRESH_TOKEN");

  if (missing.length > 0) return { client: null, missing };

  const oauth2Client = new google.auth.OAuth2(clientId, clientSecret);
  oauth2Client.setCredentials({ refresh_token: refreshToken });

  return { client: oauth2Client, missing: [] };
}

async function getCalendarClient(context?: ToolContext): Promise<calendar_v3.Calendar> {
  const { client, missing } = (await getOAuthClient(context));
  if (!client || missing.length > 0) {
    throw new Error(`Missing required secrets: ${missing.join(", ")}. Add them to the active profile's secrets.`);
  }
  return google.calendar({ version: "v3", auth: client });
}

export const listEvents = defineTool({
  namespace: "calendar",
  access: "read",
  name: "list_events",
  description: "List events from a Google Calendar (read-only)",
  secrets: GOOGLE_SECRETS,
  schema: {
    calendarId: z.string().optional().describe("Calendar ID (defaults to GOOGLE_CALENDAR_ID or 'primary')"),
    timeMin: z.string().optional().describe("Lower bound (inclusive) for event start time (RFC3339)"),
    timeMax: z.string().optional().describe("Upper bound (exclusive) for event start time (RFC3339)"),
    maxResults: z.number().int().min(1).max(2500).optional().describe("Maximum number of events to return (1-2500)"),
    q: z.string().optional().describe("Free text search terms to find events"),
    singleEvents: z.boolean().optional().describe("Whether to expand recurring events into instances"),
    orderBy: z.enum(["startTime", "updated"]).optional().describe("Order of events in the result"),
    pageToken: z.string().optional().describe("Token specifying which result page to return"),
    timeZone: z.string().optional().describe("Time zone used in the response (e.g. 'America/Los_Angeles')"),
  },
  paths: [],
  handler: async ({ calendarId, timeMin, timeMax, maxResults, q, singleEvents, orderBy, pageToken, timeZone }, context) => {
    const calendar = (await getCalendarClient(context));
    const resolvedCalendarId = calendarId || process.env.GOOGLE_CALENDAR_ID || "primary";

    let resolvedSingleEvents = singleEvents;
    if (orderBy === "startTime" && resolvedSingleEvents === undefined) {
      resolvedSingleEvents = true;
    }

    const response = await calendar.events.list({
      calendarId: resolvedCalendarId,
      timeMin,
      timeMax,
      maxResults: maxResults ?? 10,
      q,
      singleEvents: resolvedSingleEvents,
      orderBy,
      pageToken,
      timeZone,
      showDeleted: false,
    });

    return {
      calendarId: resolvedCalendarId,
      timeZone: response.data.timeZone,
      nextPageToken: response.data.nextPageToken,
      items: response.data.items ?? [],
    };
  },
  cliFormat: (result) => {
    const r = result as { items: Array<{ summary?: string; start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string }; location?: string }> };
    if (!r.items.length) return "No events found.";
    return r.items.map((e) => {
      const start = e.start?.dateTime ? new Date(e.start.dateTime).toLocaleString() : e.start?.date ?? "";
      const loc = e.location ? ` @ ${e.location}` : "";
      return `${start}  ${e.summary ?? "(no title)"}${loc}`;
    }).join("\n");
  },
});

export const listCalendars = defineTool({
  namespace: "calendar",
  access: "read",
  name: "list_calendars",
  // Exists specifically so a caller can DISCOVER a calendar id rather than
  // guess one — list_events only ever reads ONE calendar at a time
  // (default "primary", or a caller-supplied calendarId), and there was
  // previously no way to find, say, a secondary calendar a third-party
  // integration (e.g. a PagerDuty schedule sync) writes its own events
  // into. Without this, "which calendar has my on-call shifts" has no
  // answer short of guessing IDs.
  description: "List every calendar on this account (id, name, access role, primary flag) — use this to find a calendar's id before calling list_events on it",
  secrets: GOOGLE_SECRETS,
  schema: {
    maxResults: z.number().int().min(1).max(250).optional().describe("Maximum number of calendars to return (1-250)"),
  },
  paths: [],
  handler: async ({ maxResults }, context) => {
    const calendar = (await getCalendarClient(context));
    const response = await calendar.calendarList.list({ maxResults: maxResults ?? 250 });
    const items = (response.data.items ?? []).map((c) => ({
      id: c.id ?? "",
      summary: c.summary ?? "(untitled)",
      primary: c.primary ?? false,
      accessRole: c.accessRole ?? null,
      // A secondary calendar an integration writes into (rather than one
      // you subscribed to) typically shows up as "owner" access with
      // primary: false — surfaced as its own field since that is exactly
      // the distinguishing signal for "is this mine to read from", not
      // just "is this visible to me".
    }));
    return { items };
  },
  cliFormat: (result) => {
    const r = result as { items: Array<{ id: string; summary: string; primary: boolean; accessRole: string | null }> };
    if (!r.items.length) return "No calendars found.";
    return r.items
      .map((c) => `${c.primary ? "*" : " "} ${c.summary}  <${c.id}>  (${c.accessRole ?? "unknown"})`)
      .join("\n");
  },
});

export const calendarStatus = defineTool({
  namespace: "calendar",
  access: "read",
  name: "status",
  description: "Check Google Calendar MCP configuration status",
  secrets: GOOGLE_SECRETS,
  schema: {},
  paths: [],
  handler: async (_params, context) => {
    const { missing } = (await getOAuthClient(context));
    const resolvedCalendarId = process.env.GOOGLE_CALENDAR_ID || "primary";

    if (missing.length > 0) {
      return { ok: false, missing, calendarId: resolvedCalendarId };
    }

    const calendar = (await getCalendarClient(context));
    await calendar.calendarList.list({ maxResults: 1 });
    return { ok: true, calendarId: resolvedCalendarId };
  },
  cliFormat: (result) => {
    const r = result as { ok: boolean; calendarId: string; missing?: string[] };
    if (r.ok) return `Status: connected\nCalendar: ${r.calendarId}`;
    return `Status: disconnected\nMissing: ${(r.missing ?? []).join(", ")}`;
  },
});
