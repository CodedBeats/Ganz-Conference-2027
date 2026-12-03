import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
    updateAttendeeDetails: vi.fn(),
    resendStatusEmail: vi.fn(),
    resendReceipts: vi.fn(),
    getAttendeeEmails: vi.fn(),
}));
vi.mock("@/lib/registration/adminActions", () => mocks);

import { EditAttendeeButton } from "../src/components/admin/attendee-detail/EditAttendeeButton";
import { ResendEmailButtons } from "../src/components/admin/attendee-detail/ResendEmailButtons";
import { AttendeeExport } from "../src/components/admin/attendees/AttendeeExport";
import { DEFAULT_ATTENDEE_QUERY } from "../src/lib/registration/attendees";

const ID = "6f1c2a8e-4b3d-4e7f-9a2b-1c3d4e5f6a7b";

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe("EditAttendeeButton", () => {
    const openDialog = () => {
        render(<EditAttendeeButton registrationId={ID} fullName="Original Person" email="original@example.com" />);
        fireEvent.click(screen.getByRole("button", { name: "Edit name or email" }));
    };

    it("says it changes who the ticket is for, not the payment", () => {
        openDialog();
        expect(screen.getByText(/only changes who the ticket is for/)).toBeTruthy();
        expect(screen.getByText(/The payment, the price, Stripe.s receipt/)).toBeTruthy();
        expect((screen.getByLabelText("Full name") as HTMLInputElement).value).toBe("Original Person");
    });

    it("saves the new details and note, then points to the resend", async () => {
        mocks.updateAttendeeDetails.mockResolvedValue({ ok: true, applied: true, status: "approved" });
        openDialog();
        fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "New Person" } });
        fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new@example.com" } });
        fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: "Transferred" } });
        fireEvent.click(screen.getByRole("button", { name: "Save" }));

        await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Saved.*Resend/));
        expect(mocks.updateAttendeeDetails).toHaveBeenCalledWith({ registrationId: ID, fullName: "New Person", email: "new@example.com", note: "Transferred" });
    });

    it("keeps the dialog open with the server's refusal", async () => {
        mocks.updateAttendeeDetails.mockResolvedValue({ ok: false, error: { message: "Enter a valid email address.", hint: null, code: null, codeMeaning: null } });
        openDialog();
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
        await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Enter a valid email address."));
        expect(screen.getByLabelText("Full name")).toBeTruthy();
    });
});

describe("ResendEmailButtons", () => {
    it("names the status email it resends, and says how it went", async () => {
        mocks.resendStatusEmail.mockResolvedValue({ ok: true, sent: 1, failed: 0 });
        render(<ResendEmailButtons registrationId={ID} statusEmailLabels={["Membership approved"]} hasReceipt />);

        fireEvent.click(screen.getByRole("button", { name: "Resend “Membership approved”" }));
        await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Sent to their current email address."));
        expect(mocks.resendStatusEmail).toHaveBeenCalledWith({ registrationId: ID });
    });

    it("points to the Retry button when a receipt couldn't go", async () => {
        mocks.resendReceipts.mockResolvedValue({ ok: true, sent: 1, failed: 1 });
        render(<ResendEmailButtons registrationId={ID} statusEmailLabels={[]} hasReceipt />);

        expect(screen.queryByRole("button", { name: /Resend “/ })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Resend tax receipt" }));
        await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/1 sent, 1 couldn't be sent.*Retry/));
    });

    it("shows nothing when there's nothing to resend", () => {
        const { container } = render(<ResendEmailButtons registrationId={ID} statusEmailLabels={[]} hasReceipt={false} />);
        expect(container.textContent).toBe("");
    });
});

describe("AttendeeExport", () => {
    const query = { ...DEFAULT_ATTENDEE_QUERY, ticketOption: "conference_only" as const };

    it("links the CSV to the current filters", () => {
        render(<AttendeeExport query={query} />);
        expect(screen.getByRole("link", { name: "Download CSV" }).getAttribute("href")).toBe("/admin/attendees/export?option=conference_only");
    });

    it("copies the filtered emails, one per line", async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
        mocks.getAttendeeEmails.mockResolvedValue({ ok: true, emails: ["a@example.com", "b@example.com"] });
        render(<AttendeeExport query={query} />);

        fireEvent.click(screen.getByRole("button", { name: "Copy emails" }));

        await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Copied 2 email addresses, one per line."));
        expect(mocks.getAttendeeEmails).toHaveBeenCalledWith({ query: "option=conference_only" });
        expect(writeText).toHaveBeenCalledWith("a@example.com\nb@example.com");
    });
});
