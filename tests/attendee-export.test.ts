// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getCurrentUser: vi.fn(), selectAttendeesForExport: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/registration/attendees.server", () => ({ selectAttendeesForExport: mocks.selectAttendeesForExport }));
vi.mock("@/lib/auth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth")>()),
    getCurrentUser: mocks.getCurrentUser,
}));

import { GET } from "../src/app/admin/summary/export/route";
import { DEFAULT_ATTENDEE_QUERY } from "../src/lib/registration/attendees";
import {
    attendeeExportFileName,
    attendeeExportHref,
    attendeeQueryString,
    csvCell,
    toAttendeesCsv,
    uniqueEmails,
    type AttendeeExportRow,
} from "../src/lib/registration/attendeeExport";

const row = (overrides: Partial<AttendeeExportRow> = {}): AttendeeExportRow => ({
    id: "6f1c2a8e-4b3d-4e7f-9a2b-1c3d4e5f6a7b",
    full_name: "Sam Taylor",
    pronouns: "they/them",
    email: "sam@example.com",
    ticket_option: "conference_workshop",
    audience: "member",
    tier: "early_bird",
    status: "approved",
    amount_paid_cents: 108500,
    refunded_amount_cents: 0,
    created_at: "2027-01-12T03:30:00Z",
    livemode: true,
    ...overrides,
});

describe("csvCell", () => {
    it("quotes commas, quotes and line breaks", () => {
        expect(csvCell("plain")).toBe("plain");
        expect(csvCell("Alpha, Jr")).toBe('"Alpha, Jr"');
        expect(csvCell('Sam "SJ" Taylor')).toBe('"Sam ""SJ"" Taylor"');
        expect(csvCell("two\nlines")).toBe('"two\nlines"');
    });

    it("stops a spreadsheet running a name as a formula", () => {
        for (const value of ["=HYPERLINK(1)", "+61 400", "-1", "@SUM(A1)"]) {
            expect(csvCell(value).startsWith("'")).toBe(true);
        }
        expect(csvCell("=1,2")).toBe(`"'=1,2"`);
    });
});

describe("toAttendeesCsv", () => {
    it("has a header and one row per attendee, readable by Excel", () => {
        const csv = toAttendeesCsv([
            row(),
            row({ full_name: "Test, Person", pronouns: null, email: "t@example.com", livemode: false, amount_paid_cents: null, status: "pending_payment" }),
        ]);
        expect(csv.startsWith("﻿")).toBe(true);
        const lines = csv.slice(1).trimEnd().split("\r\n");
        expect(lines[0]).toBe("Name,Pronouns,Email,Ticket,Member / non-member,Price tier,Status,Amount paid (AUD),Registered,Test");
        expect(lines[1]).toBe('Sam Taylor,they/them,sam@example.com,Conference + Workshop,Member,Early Bird,Approved,"1,085.00",2027-01-12,');
        expect(lines[2]).toMatch(/^"Test, Person",,t@example.com,.*,,2027-01-12,Test$/);
    });
});

describe("links and names", () => {
    it("links the export to the query's filters on the Summary page's route, across every page", () => {
        const query = { ...DEFAULT_ATTENDEE_QUERY, ticketOption: "conference_only" as const, page: 3 };
        expect(attendeeExportHref(query)).toBe("/admin/summary/export?option=conference_only");
        expect(attendeeExportHref(DEFAULT_ATTENDEE_QUERY)).toBe("/admin/summary/export");
        expect(attendeeQueryString(query)).toBe("option=conference_only");
        expect(attendeeQueryString(DEFAULT_ATTENDEE_QUERY)).toBe("");
    });

    it("carries the coming filter, the test toggle and the name sort", () => {
        const query = { ...DEFAULT_ATTENDEE_QUERY, status: "coming" as const, includeTest: false, sort: "full_name" as const, direction: "asc" as const };
        expect(attendeeExportHref(query)).toBe("/admin/summary/export?status=coming&test=exclude&sort=full_name");
    });

    it("names the file after the ticket and the date in Brisbane", () => {
        const query = { ...DEFAULT_ATTENDEE_QUERY, ticketOption: "conference_workshop" as const };
        expect(attendeeExportFileName(query, new Date("2027-01-12T20:00:00Z"))).toBe("ganz-2027-attendees-conference-workshop-2027-01-13.csv");
        expect(attendeeExportFileName(DEFAULT_ATTENDEE_QUERY, new Date("2027-01-12T00:00:00Z"))).toBe("ganz-2027-attendees-2027-01-12.csv");
    });

    it("lists each email once", () => {
        expect(uniqueEmails([row(), row(), row({ email: "b@example.com" })])).toEqual(["sam@example.com", "b@example.com"]);
    });
});

describe("GET /admin/summary/export", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        mocks.getCurrentUser.mockReset();
        mocks.selectAttendeesForExport.mockReset();
    });

    const request = (search = "") => new Request(`http://localhost:3000/admin/summary/export${search}`);

    it("is a 404 for anyone but the admin, reading nothing", async () => {
        mocks.getCurrentUser.mockResolvedValue(null);
        expect((await GET(request())).status).toBe(404);
        mocks.getCurrentUser.mockResolvedValue({ id: "u", app_metadata: {} });
        expect((await GET(request())).status).toBe(404);
        expect(mocks.selectAttendeesForExport).not.toHaveBeenCalled();
    });

    it("sends the filtered list as a CSV download that isn't cached", async () => {
        vi.spyOn(console, "log").mockImplementation(() => {});
        mocks.getCurrentUser.mockResolvedValue({ id: "admin-1", app_metadata: { role: "admin" } });
        mocks.selectAttendeesForExport.mockResolvedValue({ ok: true, rows: [row()] });

        const response = await GET(request("?option=conference_workshop&page=4"));

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("text/csv; charset=utf-8");
        expect(response.headers.get("content-disposition")).toMatch(/^attachment; filename="ganz-2027-attendees-conference-workshop-\d{4}-\d{2}-\d{2}\.csv"$/);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.text()).toContain("sam@example.com");
        expect(mocks.selectAttendeesForExport.mock.calls[0][1]).toMatchObject({ ticketOption: "conference_workshop", page: 4 });
    });

    it("reads only the people coming, without test registrations, when asked", async () => {
        vi.spyOn(console, "log").mockImplementation(() => {});
        mocks.getCurrentUser.mockResolvedValue({ id: "admin-1", app_metadata: { role: "admin" } });
        mocks.selectAttendeesForExport.mockResolvedValue({ ok: true, rows: [] });

        await GET(request("?status=coming&test=exclude&sort=full_name"));

        expect(mocks.selectAttendeesForExport.mock.calls[0][1]).toMatchObject({ status: "coming", includeTest: false, sort: "full_name", direction: "asc" });
    });

    it("says so when the list can't be loaded", async () => {
        vi.spyOn(console, "log").mockImplementation(() => {});
        mocks.getCurrentUser.mockResolvedValue({ id: "admin-1", app_metadata: { role: "admin" } });
        mocks.selectAttendeesForExport.mockResolvedValue({ ok: false });
        expect((await GET(request())).status).toBe(500);
    });
});
