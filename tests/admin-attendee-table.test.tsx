import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

// AttendeeResults.tsx also exports the loader, which imports the server-only query
vi.mock("server-only", () => ({}));
vi.mock("@/lib/registration/attendees.server", () => ({ getAttendees: vi.fn() }));

import { DEFAULT_ATTENDEE_QUERY, toAttendeeListItem, type AttendeeQuery, type AttendeeRow } from "../src/lib/registration/attendees";
import { AttendeeResultsView } from "../src/components/admin/attendees/AttendeeResults";

const row = (overrides: Partial<AttendeeRow>): AttendeeRow => ({
    id: crypto.randomUUID(),
    full_name: "Sam Example",
    email: "sam@example.com",
    ticket_option: "conference_only",
    membership_choice: "non_member",
    audience: "non_member",
    tier: "early_bird",
    amount_paid_cents: 63500,
    refunded_amount_cents: 0,
    status: "confirmed",
    created_at: "2026-12-01T04:05:00Z",
    livemode: true,
    ...overrides,
});

const ATTENDEES = [
    row({ full_name: "Paid Person" }),
    row({
        full_name: "Waiting Member",
        email: "member@example.com",
        membership_choice: "current_member",
        audience: "member",
        status: "awaiting_verification",
    }),
    row({ full_name: "Preview Tester", livemode: false }),
].map(toAttendeeListItem);

const renderView = (query: AttendeeQuery = DEFAULT_ATTENDEE_QUERY, attendees = ATTENDEES, total = attendees.length) =>
    render(<AttendeeResultsView query={query} attendees={attendees} total={total} />);

/** The desktop table (the phone list renders the same people again). */
const table = () => screen.getByRole("table");

describe("AttendeeResultsView", () => {
    afterEach(cleanup);

    it("lists each attendee with the card's columns", () => {
        renderView();
        const headers = within(table()).getAllByRole("columnheader").map((header) => header.textContent?.replace(/[▲▼]/g, ""));
        expect(headers).toEqual(["Name", "Email", "Ticket", "Member", "Tier", "Paid", "Status", "Registered"]);

        const paid = within(table()).getByText("Paid Person").closest("tr");
        expect(paid?.textContent).toContain("sam@example.com");
        expect(paid?.textContent).toContain("Conference only");
        expect(paid?.textContent).toContain("Non-member");
        expect(paid?.textContent).toContain("$635");
        expect(paid?.textContent).toContain("Confirmed");
        expect(screen.getByText("Showing 1-3 of 3 registrations")).toBeTruthy();
    });

    it("highlights only the rows awaiting a membership check", () => {
        renderView();
        expect(within(table()).getByText("Waiting Member").closest("tr")?.className).toContain("bg-gold");
        expect(within(table()).getByText("Paid Person").closest("tr")?.className).not.toContain("bg-gold");
    });

    it("badges test registrations", () => {
        renderView();
        const tester = within(table()).getByText("Preview Tester").closest("tr");
        expect(tester && within(tester).getByText("TEST")).toBeTruthy();
        expect(within(within(table()).getByText("Paid Person").closest("tr") as HTMLElement).queryByText("TEST")).toBeNull();
    });

    it("marks the sorted column and links each header to its sort", () => {
        renderView();
        const registered = within(table()).getByRole("columnheader", { name: /Registered/ });
        expect(registered.getAttribute("aria-sort")).toBe("descending");
        expect(within(registered).getByRole("link").getAttribute("href")).toBe("/admin/attendees?dir=asc");

        const name = within(table()).getByRole("columnheader", { name: /Name/ });
        expect(name.getAttribute("aria-sort")).toBeNull();
        expect(within(name).getByRole("link").getAttribute("href")).toBe("/admin/attendees?sort=full_name");
    });

    it("pages through a long list", () => {
        renderView({ ...DEFAULT_ATTENDEE_QUERY, page: 2 }, ATTENDEES, 60);
        expect(screen.getByText("Showing 26-28 of 60 registrations")).toBeTruthy();
        expect(screen.getByText("Page 2 of 3")).toBeTruthy();
        expect(screen.getByRole("link", { name: "← Previous" }).getAttribute("href")).toBe("/admin/attendees");
        expect(screen.getByRole("link", { name: "Next →" }).getAttribute("href")).toBe("/admin/attendees?page=3");
    });

    it("says no one has paid yet on the plain list, and offers the unpaid ones", () => {
        renderView(DEFAULT_ATTENDEE_QUERY, [], 0);
        expect(screen.getByText("No one has paid for a registration yet.")).toBeTruthy();
        expect(screen.getByRole("link", { name: "Show unpaid registrations too" }).getAttribute("href")).toBe("/admin/attendees?status=all");
    });

    it("says no one has registered when even the unpaid list is empty", () => {
        renderView({ ...DEFAULT_ATTENDEE_QUERY, status: "all" }, [], 0);
        expect(screen.getByText("No one has registered yet.")).toBeTruthy();
    });

    it("offers to clear the filters when nothing matches", () => {
        renderView({ ...DEFAULT_ATTENDEE_QUERY, search: "nobody" }, [], 0);
        expect(screen.getByText("No registrations match these filters.")).toBeTruthy();
        expect(screen.getByRole("link", { name: "Clear filters" }).getAttribute("href")).toBe("/admin/attendees");
    });

    it("links back from a page past the end", () => {
        renderView({ ...DEFAULT_ATTENDEE_QUERY, page: 9 }, [], 30);
        expect(screen.getByRole("link", { name: "Go to the last page (2)" }).getAttribute("href")).toBe("/admin/attendees?page=2");
    });
});
