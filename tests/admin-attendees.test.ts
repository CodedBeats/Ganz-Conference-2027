import { describe, expect, it } from "vitest";
import {
    ATTENDEE_SEARCH_MAX_LENGTH,
    ATTENDEES_PAGE_SIZE,
    attendeesHref,
    COMING_STATUSES,
    DEFAULT_ATTENDEE_QUERY,
    isFiltered,
    PAID_LIST_STATUSES,
    pageCount,
    pageRange,
    parseAttendeeSearchParams,
    sortHref,
    statusesForFilter,
    toAttendeeListItem,
    toSearchOrFilter,
    type AttendeeRow,
} from "../src/lib/registration/attendees";

describe("parseAttendeeSearchParams", () => {
    it("defaults to everyone who paid, newest first, page 1", () => {
        expect(parseAttendeeSearchParams({})).toEqual(DEFAULT_ATTENDEE_QUERY);
        expect(DEFAULT_ATTENDEE_QUERY).toMatchObject({ status: "paid", sort: "created_at", direction: "desc", page: 1 });
    });

    it("reads every field", () => {
        expect(
            parseAttendeeSearchParams({
                status: "awaiting_verification",
                option: "conference_workshop",
                audience: "member",
                q: "  Sam  ",
                test: "include",
                sort: "full_name",
                dir: "desc",
                page: "3",
            }),
        ).toEqual({
            status: "awaiting_verification",
            ticketOption: "conference_workshop",
            audience: "member",
            search: "Sam",
            includeTest: true,
            sort: "full_name",
            direction: "desc",
            page: 3,
        });
    });

    it("drops anything it doesn't recognise rather than guessing", () => {
        expect(
            parseAttendeeSearchParams({
                status: "paid_maybe",
                option: "",
                audience: ["member", "non_member"],
                sort: "private_details",
                dir: "sideways",
                page: "0",
                test: "no",
            }),
        ).toEqual(DEFAULT_ATTENDEE_QUERY);
    });

    it.each(["-1", "1.5", "abc", "9999999", ""])("treats page %j as page 1", (page) => {
        expect(parseAttendeeSearchParams({ page }).page).toBe(1);
    });

    it("uses the column's own default direction when none is given", () => {
        expect(parseAttendeeSearchParams({ sort: "full_name" }).direction).toBe("asc");
        expect(parseAttendeeSearchParams({ sort: "amount_paid_cents" }).direction).toBe("desc");
    });

    it("cuts a very long search", () => {
        expect(parseAttendeeSearchParams({ q: "a".repeat(500) }).search).toHaveLength(ATTENDEE_SEARCH_MAX_LENGTH);
    });
});

describe("statusesForFilter", () => {
    it("leaves out the unpaid statuses by default", () => {
        expect(statusesForFilter("paid")).toBe(PAID_LIST_STATUSES);
        expect(PAID_LIST_STATUSES).not.toContain("pending_payment");
        expect(PAID_LIST_STATUSES).not.toContain("abandoned");
        expect(PAID_LIST_STATUSES).toEqual(
            expect.arrayContaining(["confirmed", "awaiting_verification", "approved", "rejected", "refunded", "cancelled"]),
        );
    });

    it("applies no status filter for all, and exactly one status otherwise", () => {
        expect(statusesForFilter("all")).toBeNull();
        expect(statusesForFilter("abandoned")).toEqual(["abandoned"]);
    });

    it("keeps only the people coming for coming: no unpaid, refunded, rejected or cancelled", () => {
        expect(statusesForFilter("coming")).toBe(COMING_STATUSES);
        expect([...COMING_STATUSES].sort()).toEqual(["approved", "awaiting_verification", "confirmed"]);
    });
});

describe("isFiltered", () => {
    it("ignores sorting and paging", () => {
        expect(isFiltered({ ...DEFAULT_ATTENDEE_QUERY, sort: "email", page: 4 })).toBe(false);
    });

    it.each([{ status: "all" as const }, { ticketOption: "conference_only" as const }, { audience: "member" as const }, { search: "x" }, { includeTest: true }])(
        "counts %j as a filter",
        (change) => {
            expect(isFiltered({ ...DEFAULT_ATTENDEE_QUERY, ...change })).toBe(true);
        },
    );
});

describe("attendeesHref", () => {
    it("is the bare path for the default view", () => {
        expect(attendeesHref(DEFAULT_ATTENDEE_QUERY)).toBe("/admin/attendees");
    });

    it("keeps the filters and only writes what isn't the default", () => {
        const query = { ...DEFAULT_ATTENDEE_QUERY, status: "all" as const, search: "o'brien & co", page: 2 };
        expect(attendeesHref(query)).toBe("/admin/attendees?status=all&q=o%27brien+%26+co&page=2");
    });

    it("leaves test registrations out by default, and writes test=include only when they're in", () => {
        expect(DEFAULT_ATTENDEE_QUERY.includeTest).toBe(false);
        expect(attendeesHref({ ...DEFAULT_ATTENDEE_QUERY, status: "coming", includeTest: true })).toBe("/admin/attendees?status=coming&test=include");
        expect(attendeesHref({ ...DEFAULT_ATTENDEE_QUERY, includeTest: false })).toBe("/admin/attendees");
    });

    it("goes back to page 1 when a filter changes, but not when paging", () => {
        const onPage3 = { ...DEFAULT_ATTENDEE_QUERY, page: 3 };
        expect(attendeesHref(onPage3, { audience: "non_member" })).toBe("/admin/attendees?audience=non_member");
        expect(attendeesHref(onPage3, { page: 4 })).toBe("/admin/attendees?page=4");
    });
});

describe("sortHref", () => {
    it("flips the direction of the current column", () => {
        expect(sortHref(DEFAULT_ATTENDEE_QUERY, "created_at")).toBe("/admin/attendees?dir=asc");
    });

    it("starts a new column at its default direction, back on page 1", () => {
        expect(sortHref({ ...DEFAULT_ATTENDEE_QUERY, page: 2 }, "full_name")).toBe("/admin/attendees?sort=full_name");
    });
});

describe("paging", () => {
    it("counts pages, with at least one", () => {
        expect(pageCount(0)).toBe(1);
        expect(pageCount(ATTENDEES_PAGE_SIZE)).toBe(1);
        expect(pageCount(ATTENDEES_PAGE_SIZE + 1)).toBe(2);
    });

    it("gives the inclusive row range for a page", () => {
        expect(pageRange(1)).toEqual({ from: 0, to: ATTENDEES_PAGE_SIZE - 1 });
        expect(pageRange(2)).toEqual({ from: ATTENDEES_PAGE_SIZE, to: 2 * ATTENDEES_PAGE_SIZE - 1 });
    });
});

describe("toSearchOrFilter", () => {
    it("matches the name or the email", () => {
        expect(toSearchOrFilter("sam")).toBe('full_name.ilike."%sam%",email.ilike."%sam%"');
    });

    it("is no filter for an empty search", () => {
        expect(toSearchOrFilter("")).toBeNull();
        expect(toSearchOrFilter(" * ")).toBeNull();
    });

    it("escapes LIKE wildcards so they match literally", () => {
        expect(toSearchOrFilter("50%_off")).toBe('full_name.ilike."%50\\\\%\\\\_off%",email.ilike."%50\\\\%\\\\_off%"');
    });

    it("keeps commas, brackets and quotes inside the quoted value", () => {
        const filter = toSearchOrFilter('a,b) or (x"');
        expect(filter).toBe('full_name.ilike."%a,b) or (x\\"%",email.ilike."%a,b) or (x\\"%"');
    });
});

describe("toAttendeeListItem", () => {
    const row = (overrides: Partial<AttendeeRow> = {}): AttendeeRow => ({
        id: "reg-1",
        full_name: "Sam Example",
        email: "sam@example.com",
        ticket_option: "conference_workshop",
        membership_choice: "joining_member",
        audience: "member",
        tier: "early_bird",
        amount_paid_cents: 108500,
        refunded_amount_cents: 0,
        status: "awaiting_verification",
        // 2:05pm in Brisbane
        created_at: "2026-12-01T04:05:00Z",
        livemode: true,
        ...overrides,
    });

    it("shows a paid member waiting for their check", () => {
        expect(toAttendeeListItem(row())).toMatchObject({
            name: "Sam Example",
            ticketLabel: "Conference + Workshop",
            membershipLabel: "Joining GANZ",
            tierLabel: "Early Bird",
            amountPaidText: "$1,085",
            refundedText: null,
            statusLabel: "Awaiting membership check",
            isAwaitingVerification: true,
            isTest: false,
        });
        expect(toAttendeeListItem(row()).registeredAt).toMatch(/1 Dec 2026.*2:05/);
    });

    it("shows an unpaid registration, a refund and a test registration", () => {
        expect(toAttendeeListItem(row({ status: "abandoned", amount_paid_cents: null })).amountPaidText).toBe("Not paid");
        expect(toAttendeeListItem(row({ status: "refunded", refunded_amount_cents: 108500 })).refundedText).toBe("$1,085 refunded");
        expect(toAttendeeListItem(row({ livemode: false })).isTest).toBe(true);
    });
});
