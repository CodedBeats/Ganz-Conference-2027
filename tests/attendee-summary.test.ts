// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));

import { DEFAULT_ATTENDEE_QUERY } from "../src/lib/registration/attendees";
import { attendeeExportHref } from "../src/lib/registration/attendeeExport";
import {
    parseSummarySearchParams,
    SUMMARY_EXPORT_LISTS,
    summaryExportQuery,
    summaryHref,
    toAttendeeSummary,
    type AttendeeSummary,
    type AttendeeSummaryRow,
} from "../src/lib/registration/summary";
import { getAttendeeSummary } from "../src/lib/registration/summary.server";

const row = (category: string, value: string | null, attendees: number): AttendeeSummaryRow => ({ category, value, attendees });

/** One card's items as `label: count`, all groups together. */
const itemsOf = (summary: AttendeeSummary, cardId: string) =>
    Object.fromEntries(summary.cards.find((card) => card.id === cardId)!.groups.flatMap((group) => group.items.map((item) => [item.label, item.count])));

const ROWS: AttendeeSummaryRow[] = [
    row("ticket_option", "conference_only", 3),
    row("ticket_option", "conference_workshop", 2),
    row("tier", "early_bird", 5),
    row("membership_choice", "current_member", 2),
    row("membership_choice", "joining_member", 1),
    row("membership_choice", "non_member", 2),
    row("heard_about", "social_media", 4),
    row("heard_about", null, 1),
    row("connection_to_gestalt", "gestalt_student", 5),
    // Multi-select: 5 people, 7 picks
    row("dietary", "vegan", 3),
    row("dietary", "gluten_free", 3),
    row("dietary", "none", 1),
];

describe("toAttendeeSummary", () => {
    it("totals the people coming from the ticket counts", () => {
        expect(toAttendeeSummary(ROWS).total).toBe(5);
        expect(toAttendeeSummary([]).total).toBe(0);
    });

    it("lists every option in the form's order, with 0 when nobody picked it", () => {
        const summary = toAttendeeSummary(ROWS);
        const tickets = summary.cards.find((card) => card.id === "tickets")!;
        expect(tickets.groups.map((group) => group.heading)).toEqual(["Ticket", "Price tier", "Membership"]);
        expect(tickets.groups[0].items).toEqual([
            { label: "Conference only", count: 3 },
            { label: "Conference + Workshop", count: 2 },
        ]);
        expect(tickets.groups[1].items).toEqual([
            { label: "Early Bird", count: 5 },
            { label: "Full Registration", count: 0 },
        ]);
        expect(tickets.groups[2].items.map((item) => item.label)).toEqual(["Member", "Joining GANZ", "Non-member"]);
    });

    it("shows the cards in a fixed order", () => {
        expect(toAttendeeSummary(ROWS).cards.map((card) => card.id)).toEqual(["tickets", "pronouns", "heard-about", "connection", "dietary"]);
    });

    it("counts the pronoun choices, with typed ones as Other pointing to the attendee pages", () => {
        const summary = toAttendeeSummary([...ROWS, row("pronouns", "she/her", 2), row("pronouns", "other", 1), row("pronouns", null, 2)]);
        expect(itemsOf(summary, "pronouns")).toEqual({ "she/her": 2, "he/him": 0, "they/them": 0, Other: 1, "Not answered": 2 });
        expect(summary.cards.find((card) => card.id === "pronouns")!.note).toMatch(/attendee page/);
    });

    it("counts each dietary pick, says they don't add up, and adds no empty buckets", () => {
        const summary = toAttendeeSummary(ROWS);
        const dietary = itemsOf(summary, "dietary");
        expect(dietary).toEqual({
            "No dietary requirements": 1,
            Vegetarian: 0,
            Vegan: 3,
            "Gluten-free": 3,
            "Other dietary requirement or food allergy": 0,
        });
        expect(Object.values(dietary).reduce((sum, count) => sum + count, 0)).toBeGreaterThan(summary.total);
        expect(summary.cards.find((card) => card.id === "dietary")!.note).toMatch(/more than one/);
    });

    it("adds a 'no answer' row only when someone has it", () => {
        const summary = toAttendeeSummary(ROWS);
        expect(itemsOf(summary, "heard-about")["Not answered"]).toBe(1);
        expect(itemsOf(summary, "connection")).not.toHaveProperty("Not answered");
    });

    it("counts deleted private details as no answer on record", () => {
        const summary = toAttendeeSummary([row("ticket_option", "conference_only", 2), row("dietary", null, 2)]);
        expect(itemsOf(summary, "dietary")["No answer on record"]).toBe(2);
    });

    it("skips categories and values it doesn't know", () => {
        const summary = toAttendeeSummary([
            row("accommodation", "premium", 4),
            row("pronouns", "xe/xem", 3),
            row("dietary", "keto", 2),
            row("ticket_option", "gala_dinner", 1),
        ]);
        expect(summary.total).toBe(0);
        expect(itemsOf(summary, "dietary")).not.toHaveProperty("keto");
        expect(JSON.stringify(summary)).not.toMatch(/accommodation|premium|xe\/xem|keto|gala/);
    });
});

describe("the page's query", () => {
    it("leaves test registrations out unless told otherwise", () => {
        expect(parseSummarySearchParams({})).toEqual({ includeTest: false });
        expect(parseSummarySearchParams({ test: "include" })).toEqual({ includeTest: true });
        expect(parseSummarySearchParams({ test: "nonsense" })).toEqual({ includeTest: false });
        // the old way of leaving them out still does
        expect(parseSummarySearchParams({ test: "exclude" })).toEqual({ includeTest: false });
        expect(parseSummarySearchParams({ test: ["include", "include"] })).toEqual({ includeTest: false });
    });

    it("links to the default view without a query string", () => {
        expect(summaryHref({ includeTest: false })).toBe("/admin/summary");
        expect(summaryHref({ includeTest: true })).toBe("/admin/summary?test=include");
    });
});

describe("the export lists", () => {
    it("has everyone, then one list per ticket", () => {
        expect(SUMMARY_EXPORT_LISTS.map((list) => [list.label, list.ticketOption])).toEqual([
            ["Everyone", null],
            ["Conference only", "conference_only"],
            ["Conference + Workshop", "conference_workshop"],
        ]);
    });

    it("exports the people coming, sorted by name, following the test toggle", () => {
        expect(summaryExportQuery("conference_workshop", false)).toEqual({
            ...DEFAULT_ATTENDEE_QUERY,
            status: "coming",
            ticketOption: "conference_workshop",
            includeTest: false,
            sort: "full_name",
            direction: "asc",
        });
        expect(attendeeExportHref(summaryExportQuery(null, false))).toBe("/admin/summary/export?status=coming&sort=full_name");
        expect(attendeeExportHref(summaryExportQuery("conference_only", true))).toBe(
            "/admin/summary/export?status=coming&option=conference_only&test=include&sort=full_name",
        );
    });
});

describe("getAttendeeSummary", () => {
    afterEach(() => {
        vi.restoreAllMocks();
        mocks.rpc.mockReset();
    });

    it("asks the database for the counts, passing the test toggle", async () => {
        mocks.rpc.mockResolvedValue({ data: ROWS, error: null });
        const result = await getAttendeeSummary(false);
        expect(mocks.rpc).toHaveBeenCalledWith("attendee_summary", { p_include_test: false });
        expect(result.ok && result.summary.total).toBe(5);
    });

    it("fails closed when the database refuses (e.g. not an admin)", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "not_admin" } });
        expect(await getAttendeeSummary(true)).toEqual({ ok: false });
    });
});
