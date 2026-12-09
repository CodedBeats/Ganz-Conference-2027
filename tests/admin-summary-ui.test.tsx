import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ getAttendeeEmails: vi.fn() }));
vi.mock("@/lib/registration/adminActions", () => mocks);

import { SummaryCards } from "../src/components/admin/summary/SummaryCards";
import { SummaryExport } from "../src/components/admin/summary/SummaryExport";
import { TestToggle } from "../src/components/admin/summary/TestToggle";
import { toAttendeeSummary } from "../src/lib/registration/summary";

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe("SummaryCards", () => {
    const summary = toAttendeeSummary([
        { category: "ticket_option", value: "conference_only", attendees: 1 },
        { category: "dietary", value: "vegan", attendees: 1 },
        { category: "dietary", value: "gluten_free", attendees: 1 },
    ]);

    it("shows the total and each card's counts", () => {
        render(<SummaryCards summary={summary} />);
        expect(screen.getByText("person is coming")).toBeTruthy();
        const dietary = screen.getByRole("article", { name: "Dietary requirements" });
        expect(within(dietary).getByText("Vegan").nextSibling?.textContent).toBe("1");
        expect(within(dietary).getByText("Vegetarian").nextSibling?.textContent).toBe("0");
    });

    it("says the dietary counts don't add up to the total", () => {
        render(<SummaryCards summary={summary} />);
        const dietary = screen.getByRole("article", { name: "Dietary requirements" });
        expect(within(dietary).getByText(/People can pick more than one/)).toBeTruthy();
    });
});

describe("TestToggle", () => {
    it("links both views and marks the current one", () => {
        render(<TestToggle query={{ includeTest: false }} />);
        const include = screen.getByRole("link", { name: "Include test registrations" });
        const realOnly = screen.getByRole("link", { name: "Real registrations only" });
        expect(include.getAttribute("href")).toBe("/admin/summary?test=include");
        expect(realOnly.getAttribute("href")).toBe("/admin/summary");
        expect(realOnly.getAttribute("aria-current")).toBe("page");
        expect(include.getAttribute("aria-current")).toBeNull();
    });
});

describe("SummaryExport", () => {
    it("links one CSV per list, following the test toggle", () => {
        render(<SummaryExport includeTest />);
        expect(screen.getByRole("link", { name: "Download CSV: Everyone" }).getAttribute("href")).toBe(
            "/admin/summary/export?status=coming&test=include&sort=full_name",
        );
        expect(screen.getByRole("link", { name: "Download CSV: Conference only" }).getAttribute("href")).toBe(
            "/admin/summary/export?status=coming&option=conference_only&test=include&sort=full_name",
        );
        expect(screen.getByRole("link", { name: "Download CSV: Conference + Workshop" }).getAttribute("href")).toBe(
            "/admin/summary/export?status=coming&option=conference_workshop&test=include&sort=full_name",
        );
    });

    it("copies one list's emails, one per line", async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
        mocks.getAttendeeEmails.mockResolvedValue({ ok: true, emails: ["a@example.com", "b@example.com"] });
        render(<SummaryExport includeTest={false} />);

        fireEvent.click(screen.getByRole("button", { name: "Copy emails: Conference only" }));

        await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied 2 email addresses, one per line."));
        expect(mocks.getAttendeeEmails).toHaveBeenCalledWith({ query: "status=coming&option=conference_only&sort=full_name" });
        expect(writeText).toHaveBeenCalledWith("a@example.com\nb@example.com");
    });

    it("shows the server's refusal", async () => {
        mocks.getAttendeeEmails.mockResolvedValue({ ok: false, error: { message: "The emails couldn't be loaded.", hint: "Refresh the page and try again.", code: null, codeMeaning: null } });
        render(<SummaryExport includeTest={false} />);

        fireEvent.click(screen.getByRole("button", { name: "Copy emails: Everyone" }));

        await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("The emails couldn't be loaded."));
    });
});
