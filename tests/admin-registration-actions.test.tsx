import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ approveMembership: vi.fn(), requestMembershipDifference: vi.fn(), rejectMembership: vi.fn() }));
vi.mock("@/lib/registration/adminActions", () => ({
    approveMembership: mocks.approveMembership,
    requestMembershipDifference: mocks.requestMembershipDifference,
    rejectMembership: mocks.rejectMembership,
}));

import { RegistrationActions } from "../src/components/admin/attendee-detail/RegistrationActions";
import type { MembershipCheck } from "../src/lib/registration/attendeeDetail";
import { toCents } from "../src/lib/registration/money";
import type { DifferenceLink, DifferenceSummary } from "../src/lib/registration/difference";
import type { RegistrationStatus } from "../src/lib/registration/status";

const ID = "6f1c2a8e-4b3d-4e7f-9a2b-1c3d4e5f6a7b";

const CHECK: MembershipCheck = {
    choice: "current_member",
    choiceLabel: "I'm a current GANZ member",
    membershipName: "Samantha Example",
    membershipEmail: "sam@work.example.com",
    registrationName: "Sam Example",
    registrationEmail: "sam@example.com",
    isNameDifferent: true,
    isEmailDifferent: true,
};

const QUOTE = { amount: toCents(15000), amountText: "$150", fullPriceText: "$785" };
const NO_LINKS: DifferenceSummary = { quote: QUOTE, links: [] };

const link = (overrides: Partial<DifferenceLink> = {}): DifferenceLink => ({
    id: "link-1",
    status: "open",
    statusLabel: "Waiting for payment",
    url: "https://checkout.stripe.com/c/pay/cs_test_1",
    amountText: "$150",
    sentAt: "9 Jan 2027, 11:00 pm",
    expiresAt: "10 Jan 2027, 10:55 pm",
    expiresAtIso: "2027-01-10T12:55:00Z",
    isPastDeadline: false,
    paidAt: null,
    ...overrides,
});

const renderActions = (status: RegistrationStatus = "awaiting_verification", difference: DifferenceSummary = NO_LINKS) =>
    render(<RegistrationActions registrationId={ID} name="Sam Example" status={status} membershipCheck={CHECK} difference={difference} refundText="$635" />);

const openDialog = () => fireEvent.click(screen.getByRole("button", { name: "Approve membership" }));
const dialog = () => screen.getByRole("dialog");

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe("RegistrationActions - approve", () => {
    it("asks for confirmation, repeating the membership details to check", async () => {
        renderActions();
        openDialog();

        expect(await screen.findByRole("dialog")).toBeTruthy();
        expect(within(dialog()).getByText("Samantha Example")).toBeTruthy();
        expect(within(dialog()).getByText("sam@work.example.com")).toBeTruthy();
        expect(mocks.approveMembership).not.toHaveBeenCalled();
    });

    it("approves on confirm and shows the new status", async () => {
        mocks.approveMembership.mockResolvedValue({ ok: true, applied: true, status: "approved" });
        renderActions();
        openDialog();
        fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));

        expect(await screen.findByRole("status")).toHaveProperty("textContent", 'Done. The registration is now "Approved".');
        expect(mocks.approveMembership).toHaveBeenCalledWith({ registrationId: ID });
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("disables both buttons while the approval is in flight", async () => {
        let finish: (value: unknown) => void = () => {};
        mocks.approveMembership.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        renderActions();
        openDialog();
        const confirm = within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" });
        fireEvent.click(confirm);

        await waitFor(() => expect(confirm).toHaveProperty("disabled", true));
        expect(within(dialog()).getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);
        fireEvent.click(confirm);
        expect(mocks.approveMembership).toHaveBeenCalledTimes(1);

        finish({ ok: true, applied: true, status: "approved" });
        await screen.findByRole("status");
    });

    it("says nothing changed when the registration had already moved on", async () => {
        mocks.approveMembership.mockResolvedValue({ ok: true, applied: false, status: "cancelled" });
        renderActions();
        openDialog();
        fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));

        expect((await screen.findByRole("status")).textContent).toMatch(/Nothing changed: this registration is already "Cancelled"/);
    });

    it("keeps the dialog open with the error when the approval fails", async () => {
        mocks.approveMembership.mockResolvedValue({
            ok: false,
            error: { message: "Your account doesn't have permission to change registrations.", hint: "Sign in with the admin account.", code: null, codeMeaning: null },
        });
        renderActions();
        openDialog();
        fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));

        const alert = await within(dialog()).findByRole("alert");
        expect(alert.textContent).toContain("doesn't have permission");
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("offers nothing once the membership has been decided", () => {
        renderActions("approved", { quote: null, links: [] });
        expect(screen.queryByRole("button", { name: "Approve membership" })).toBeNull();
        expect(screen.getByText(/nothing to do/)).toBeTruthy();
    });
});

describe("RegistrationActions - the difference (P2-23b)", () => {
    it("offers to charge the quoted difference, and confirms before making the link", async () => {
        mocks.requestMembershipDifference.mockResolvedValue({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_1", expiresAt: "2027-01-10T12:55:00Z" });
        renderActions();

        fireEvent.click(screen.getByRole("button", { name: "Charge the difference ($150)" }));
        const confirmDialog = await screen.findByRole("dialog");
        expect(confirmDialog.textContent).toContain("$785");
        expect(mocks.requestMembershipDifference).not.toHaveBeenCalled();

        fireEvent.click(within(confirmDialog).getByRole("button", { name: "Make the link" }));
        expect((await screen.findByRole("status")).textContent).toContain("Link made and emailed to Sam Example. You can also copy it below.");
        expect(mocks.requestMembershipDifference).toHaveBeenCalledWith({ registrationId: ID });
    });

    it("shows the open link and its deadline instead of a second charge button", () => {
        renderActions("awaiting_verification", { quote: QUOTE, links: [link()] });

        expect(screen.queryByRole("button", { name: /Charge the difference/ })).toBeNull();
        expect(screen.getByText("https://checkout.stripe.com/c/pay/cs_test_1")).toBeTruthy();
        expect(screen.getByText("10 Jan 2027, 10:55 pm")).toBeTruthy();
        expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
    });

    it("tells the approve dialog that the open link will be closed", async () => {
        renderActions("awaiting_verification", { quote: QUOTE, links: [link()] });
        openDialog();
        expect((await screen.findByRole("dialog")).textContent).toContain("will be closed");
    });

    it("hides the URL once the deadline has passed, and still won't offer a second link until Stripe expires it", () => {
        renderActions("awaiting_verification", { quote: QUOTE, links: [link({ url: null, isPastDeadline: true })] });
        expect(screen.queryByText(/checkout\.stripe\.com/)).toBeNull();
        expect(screen.getByText(/passed its deadline/)).toBeTruthy();
        expect(screen.queryByRole("button", { name: /new link/ })).toBeNull();
    });

    it("offers a new link after the last one expired", () => {
        renderActions("awaiting_verification", { quote: QUOTE, links: [link({ status: "expired", statusLabel: "Expired", url: null })] });
        expect(screen.getByText(/expired on/)).toBeTruthy();
        expect(screen.getByRole("button", { name: "Make a new link to pay the difference" })).toBeTruthy();
    });

    it("shows a paid difference on a converted registration, with nothing left to do", () => {
        renderActions("confirmed", { quote: null, links: [link({ status: "paid", statusLabel: "Paid", url: null, paidAt: "10 Jan 2027, 9:00 am" })] });
        expect(screen.getByText(/Paid the difference \(\$150\) on 10 Jan 2027, 9:00 am/)).toBeTruthy();
        expect(screen.queryByRole("button")).toBeNull();
    });
});

describe("RegistrationActions - reject and refund (P2-23a)", () => {
    const openReject = async () => {
        fireEvent.click(screen.getByRole("button", { name: "Reject and refund" }));
        return screen.findByRole("dialog");
    };

    it("confirms the refund amount and sends the optional reason", async () => {
        mocks.rejectMembership.mockResolvedValue({ ok: true, applied: true, status: "rejected" });
        renderActions();

        const confirmDialog = await openReject();
        expect(confirmDialog.textContent).toContain("refund $635");
        fireEvent.change(within(confirmDialog).getByLabelText(/Reason/), { target: { value: "No membership found under either email" } });
        fireEvent.click(within(confirmDialog).getByRole("button", { name: "Reject and refund" }));

        expect((await screen.findByRole("status")).textContent).toContain("The refund of $635 has been sent to Stripe");
        expect(mocks.rejectMembership).toHaveBeenCalledWith({ registrationId: ID, reason: "No membership found under either email" });
    });

    it("keeps the dialog open with Stripe's error, saying nothing changed", async () => {
        mocks.rejectMembership.mockResolvedValue({
            ok: false,
            error: {
                message: "Stripe couldn't make the refund, so nothing was changed and no email was sent.",
                hint: "Try again in a moment.",
                code: "balance_insufficient",
                codeMeaning: "Insufficient funds in your Stripe balance.",
            },
        });
        renderActions();
        const confirmDialog = await openReject();
        fireEvent.click(within(confirmDialog).getByRole("button", { name: "Reject and refund" }));

        const alert = await within(dialog()).findByRole("alert");
        expect(alert.textContent).toContain("nothing was changed");
        expect(alert.textContent).toContain("Insufficient funds");
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("says the refund is confirmed when Stripe's webhook got there first", async () => {
        mocks.rejectMembership.mockResolvedValue({ ok: true, applied: true, status: "refunded" });
        renderActions();
        fireEvent.click(within(await openReject()).getByRole("button", { name: "Reject and refund" }));
        expect((await screen.findByRole("status")).textContent).toBe("Rejected, and the refund of $635 is confirmed.");
    });

    it("mentions the open difference link, and stands out once the deadline has passed", async () => {
        const { unmount } = renderActions("awaiting_verification", { quote: QUOTE, links: [link()] });
        expect(screen.getByRole("button", { name: "Reject and refund" }).className).not.toContain("bg-red-700");
        expect((await openReject()).textContent).toContain("will be closed");
        unmount();

        renderActions("awaiting_verification", { quote: QUOTE, links: [link({ status: "expired", statusLabel: "Expired", url: null })] });
        expect(screen.getByRole("button", { name: "Reject and refund" }).className).toContain("bg-red-700");
    });
});
