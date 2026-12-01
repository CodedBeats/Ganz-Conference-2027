import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ approveMembership: vi.fn() }));
vi.mock("@/lib/registration/adminActions", () => ({ approveMembership: mocks.approveMembership }));

import { RegistrationActions } from "../src/components/admin/attendee-detail/RegistrationActions";
import type { MembershipCheck } from "../src/lib/registration/attendeeDetail";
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

const renderActions = (status: RegistrationStatus = "awaiting_verification") =>
    render(<RegistrationActions registrationId={ID} name="Sam Example" status={status} membershipCheck={CHECK} />);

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
        renderActions("approved");
        expect(screen.queryByRole("button", { name: "Approve membership" })).toBeNull();
        expect(screen.getByText(/nothing to do/)).toBeTruthy();
    });
});
