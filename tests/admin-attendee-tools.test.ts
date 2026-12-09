import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    getCurrentUser: vi.fn(),
    rpc: vi.fn(),
    selectStatus: vi.fn(),
    revalidatePath: vi.fn(),
    resendEmails: vi.fn(),
    retryEmail: vi.fn(),
    selectAttendeesForExport: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({
    createClient: async () => ({
        rpc: mocks.rpc,
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.selectStatus }) }) }),
    }),
}));
vi.mock("@/lib/registration/emailDelivery.server", () => ({ resendEmails: mocks.resendEmails, retryEmail: mocks.retryEmail }));
vi.mock("@/lib/registration/attendees.server", () => ({ selectAttendeesForExport: mocks.selectAttendeesForExport }));
vi.mock("@/lib/auth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth")>()),
    getCurrentUser: mocks.getCurrentUser,
}));

import {
    getAttendeeEmails,
    resendReceipts,
    resendStatusEmail,
    retryRegistrationEmail,
    updateAttendeeDetails,
} from "../src/lib/registration/adminActions";
import { canEditAttendee, resendableStatusEmails, updateAttendeeSchema } from "../src/lib/registration/adminActions.shared";
import { REGISTRATION_STATUSES } from "../src/lib/registration/status";

const ID = "6f1c2a8e-4b3d-4e7f-9a2b-1c3d4e5f6a7b";
const admin: Partial<User> = { id: "admin-1", email: "admin@example.com", app_metadata: { role: "admin" } };

beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getCurrentUser.mockResolvedValue(admin);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("the shared rules", () => {
    it("lets a registration be edited once it's been paid", () => {
        for (const status of REGISTRATION_STATUSES) {
            expect(canEditAttendee(status)).toBe(status !== "pending_payment" && status !== "abandoned");
        }
    });

    it("resends the attendee's status email, never GANZ's alert or the receipt", () => {
        expect(resendableStatusEmails("confirmed")).toEqual(["non_member_confirmation"]);
        expect(resendableStatusEmails("awaiting_verification")).toEqual(["member_payment_received"]);
        expect(resendableStatusEmails("approved")).toEqual(["membership_approved"]);
        expect(resendableStatusEmails("rejected")).toEqual(["membership_not_verified"]);
        expect(resendableStatusEmails("pending_payment")).toEqual([]);
    });

    it("checks the name and email like the form does", () => {
        expect(updateAttendeeSchema.parse({ registrationId: ID, fullName: " Sam ", email: " SAM@Example.com ", note: "  " })).toEqual({
            registrationId: ID,
            fullName: "Sam",
            email: "sam@example.com",
            note: undefined,
        });
        expect(updateAttendeeSchema.safeParse({ registrationId: ID, fullName: "", email: "sam@example.com" }).success).toBe(false);
        expect(updateAttendeeSchema.safeParse({ registrationId: ID, fullName: "Sam", email: "nope" }).success).toBe(false);
    });
});

describe("updateAttendeeDetails", () => {
    const input = { registrationId: ID, fullName: "New Person", email: "new@example.com", note: "Transferred" };

    it("saves through the database function and refreshes the admin pages", async () => {
        mocks.rpc.mockResolvedValue({ data: [{ applied: true, status: "approved" }], error: null });
        expect(await updateAttendeeDetails(input)).toEqual({ ok: true, applied: true, status: "approved" });
        expect(mocks.rpc).toHaveBeenCalledWith("update_attendee_details", {
            p_registration_id: ID,
            p_full_name: "New Person",
            p_email: "new@example.com",
            p_reason: "Transferred",
        });
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin", "layout");
    });

    it("refuses a non-admin, and a bad email, without calling the database", async () => {
        mocks.getCurrentUser.mockResolvedValue({ ...admin, app_metadata: {} });
        expect(await updateAttendeeDetails(input)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/permission/) } });

        mocks.getCurrentUser.mockResolvedValue(admin);
        expect(await updateAttendeeDetails({ ...input, email: "nope" })).toMatchObject({ ok: false, error: { message: "Enter a valid email address." } });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("explains the database's refusals", async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "not_paid" } });
        expect(await updateAttendeeDetails(input)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/never paid/) } });
        mocks.rpc.mockResolvedValue({ data: null, error: { code: "23514", message: "new row violates check constraint" } });
        expect(await updateAttendeeDetails(input)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/can't be saved/) } });
    });
});

describe("resending", () => {
    it("resends the email for the registration's current status, decided on the server", async () => {
        mocks.selectStatus.mockResolvedValue({ data: { status: "approved" }, error: null });
        mocks.resendEmails.mockResolvedValue(["sent"]);
        expect(await resendStatusEmail({ registrationId: ID })).toEqual({ ok: true, sent: 1, failed: 0 });
        expect(mocks.resendEmails).toHaveBeenCalledWith(ID, ["membership_approved"], "admin-1");
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin", "layout");
    });

    it("has nothing to resend for an unpaid registration", async () => {
        mocks.selectStatus.mockResolvedValue({ data: { status: "pending_payment" }, error: null });
        expect(await resendStatusEmail({ registrationId: ID })).toMatchObject({ ok: false });
        expect(mocks.resendEmails).not.toHaveBeenCalled();
    });

    it("resends the receipts, and reports one that couldn't go", async () => {
        mocks.resendEmails.mockResolvedValue(["sent", "failed"]);
        expect(await resendReceipts({ registrationId: ID })).toEqual({ ok: true, sent: 1, failed: 1 });
        expect(mocks.resendEmails).toHaveBeenCalledWith(ID, ["payment_receipt"], "admin-1");

        mocks.resendEmails.mockResolvedValue(["skipped"]);
        expect(await resendReceipts({ registrationId: ID })).toMatchObject({ ok: false, error: { message: "Nothing could be sent." } });
    });

});

describe("the email actions refuse anyone but the admin", () => {
    const ACTIONS = [
        ["resendStatusEmail", () => resendStatusEmail({ registrationId: ID })],
        ["resendReceipts", () => resendReceipts({ registrationId: ID })],
        ["retryRegistrationEmail", () => retryRegistrationEmail({ emailId: ID })],
    ] as const;
    const CALLERS = [
        ["signed out", null, /signed in/i],
        ["a signed-in non-admin", { ...admin, app_metadata: {} }, /permission/i],
    ] as const;

    it.each(CALLERS.flatMap(([who, user, message]) => ACTIONS.map(([name, run]) => [name, who, user, message, run] as const)))(
        "%s refuses %s without reading or sending anything",
        async (_name, _who, user, message, run) => {
            mocks.getCurrentUser.mockResolvedValue(user);
            expect(await run()).toMatchObject({ ok: false, error: { message: expect.stringMatching(message) } });
            expect(mocks.selectStatus).not.toHaveBeenCalled();
            expect(mocks.resendEmails).not.toHaveBeenCalled();
            expect(mocks.retryEmail).not.toHaveBeenCalled();
            expect(mocks.revalidatePath).not.toHaveBeenCalled();
        },
    );
});

describe("getAttendeeEmails", () => {
    it("works out the filters on the server and returns each address once", async () => {
        mocks.selectAttendeesForExport.mockResolvedValue({ ok: true, rows: [{ email: "a@example.com" }, { email: "a@example.com" }, { email: "b@example.com" }] });
        expect(await getAttendeeEmails({ query: "option=conference_only&status=all" })).toEqual({ ok: true, emails: ["a@example.com", "b@example.com"] });
        expect(mocks.selectAttendeesForExport.mock.calls[0][1]).toMatchObject({ ticketOption: "conference_only", status: "all" });
    });

    it("reads a Summary list's query: the people coming, without test registrations by default", async () => {
        mocks.selectAttendeesForExport.mockResolvedValue({ ok: true, rows: [] });
        await getAttendeeEmails({ query: "status=coming&option=conference_workshop&sort=full_name" });
        expect(mocks.selectAttendeesForExport.mock.calls[0][1]).toMatchObject({
            status: "coming",
            ticketOption: "conference_workshop",
            includeTest: false,
            sort: "full_name",
        });
    });

    it("includes test registrations when the list asks for them", async () => {
        mocks.selectAttendeesForExport.mockResolvedValue({ ok: true, rows: [] });
        await getAttendeeEmails({ query: "status=coming&test=include&sort=full_name" });
        expect(mocks.selectAttendeesForExport.mock.calls[0][1]).toMatchObject({ status: "coming", includeTest: true });
    });

    it("refuses a non-admin without reading anything", async () => {
        mocks.getCurrentUser.mockResolvedValue({ ...admin, app_metadata: {} });
        expect(await getAttendeeEmails({ query: "" })).toMatchObject({ ok: false });
        expect(mocks.selectAttendeesForExport).not.toHaveBeenCalled();
    });
});
