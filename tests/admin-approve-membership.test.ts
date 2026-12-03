import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { User } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    getCurrentUser: vi.fn(),
    rpc: vi.fn(),
    revalidatePath: vi.fn(),
    closeOpenDifferenceLink: vi.fn(),
}));

vi.mock("server-only", () => ({}));
// Emails are sent after the response; here they're only checked as asked for (emailDelivery has its own tests)
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/registration/difference.server", () => ({ closeOpenDifferenceLink: mocks.closeOpenDifferenceLink }));
vi.mock("@/lib/auth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth")>()),
    getCurrentUser: mocks.getCurrentUser,
}));

import { approveMembership } from "../src/lib/registration/adminActions";
import { alreadyMovedOnMessage, availableActions } from "../src/lib/registration/adminActions.shared";
import { REGISTRATION_STATUSES } from "../src/lib/registration/status";

const ID = "6f1c2a8e-4b3d-4e7f-9a2b-1c3d4e5f6a7b";
const makeUser = (role: string | undefined): Partial<User> => ({ id: "user-1", email: "admin@example.com", app_metadata: { role } });

let log: MockInstance<typeof console.log>;

beforeEach(() => {
    log = vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getCurrentUser.mockResolvedValue(makeUser("admin"));
    mocks.closeOpenDifferenceLink.mockResolvedValue({ kind: "closed" });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const emailLogs = () => log.mock.calls.map((call) => String(call[0])).filter((line) => line.includes("sending"));

describe("availableActions", () => {
    it("only offers approve, the difference and reject while a membership is awaiting its check", () => {
        for (const status of REGISTRATION_STATUSES) {
            expect(availableActions(status)).toEqual(status === "awaiting_verification" ? ["approve", "charge_difference", "reject"] : []);
        }
    });

    it("names the current status when nothing changed", () => {
        expect(alreadyMovedOnMessage("approved")).toContain('"Approved"');
    });
});

describe("approveMembership", () => {
    it("tells a signed-out caller their session expired, without calling the DB", async () => {
        mocks.getCurrentUser.mockResolvedValue(null);
        const result = await approveMembership({ registrationId: ID });
        expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/session has expired/) } });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("refuses a non-admin without calling the DB", async () => {
        mocks.getCurrentUser.mockResolvedValue(makeUser(undefined));
        const result = await approveMembership({ registrationId: ID });
        expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/permission/) } });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("refuses an id that isn't a uuid without calling the DB", async () => {
        const result = await approveMembership({ registrationId: "1 or 1=1" });
        expect(result).toMatchObject({ ok: false, error: { message: "This registration couldn't be found." } });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("approves, refreshes the admin pages and asks for the approval email", async () => {
        mocks.rpc.mockResolvedValue({ data: [{ applied: true, status: "approved" }], error: null });

        const result = await approveMembership({ registrationId: ID });

        expect(mocks.rpc).toHaveBeenCalledWith("approve_membership", { p_registration_id: ID });
        expect(result).toEqual({ ok: true, applied: true, status: "approved" });
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin", "layout");
        expect(emailLogs()).toEqual([expect.stringMatching(/now approved; sending .*membership_approved/)]);
    });

    it("changes nothing on a second approve, but still refreshes so the page shows the real status", async () => {
        mocks.rpc.mockResolvedValue({ data: [{ applied: false, status: "approved" }], error: null });

        const result = await approveMembership({ registrationId: ID });

        expect(result).toEqual({ ok: true, applied: false, status: "approved" });
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin", "layout");
        expect(emailLogs()).toEqual([]);
    });

    it("closes an open difference link before approving", async () => {
        mocks.rpc.mockResolvedValue({ data: [{ applied: true, status: "approved" }], error: null });
        await approveMembership({ registrationId: ID });
        expect(mocks.closeOpenDifferenceLink).toHaveBeenCalledWith(expect.anything(), ID, "admin:approveMembership");
        expect(mocks.closeOpenDifferenceLink.mock.invocationCallOrder[0]).toBeLessThan(mocks.rpc.mock.invocationCallOrder[0]);
    });

    it("doesn't approve someone who has just paid the difference", async () => {
        mocks.closeOpenDifferenceLink.mockResolvedValue({ kind: "paid" });
        const result = await approveMembership({ registrationId: ID });
        expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/just paid the difference/) } });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("doesn't approve when the open link couldn't be closed", async () => {
        mocks.closeOpenDifferenceLink.mockResolvedValue({ kind: "error", message: "Stripe couldn't close the open payment link." });
        const result = await approveMembership({ registrationId: ID });
        expect(result).toMatchObject({ ok: false, error: { message: "Stripe couldn't close the open payment link." } });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it("explains the database's refusals", async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: "42501", message: "not_admin" } });
        expect(await approveMembership({ registrationId: ID })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/permission/) } });

        mocks.rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "not_found" } });
        expect(await approveMembership({ registrationId: ID })).toMatchObject({ ok: false, error: { message: "This registration couldn't be found." } });
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("treats an answer without a known status as an error", async () => {
        mocks.rpc.mockResolvedValue({ data: [], error: null });
        expect(await approveMembership({ registrationId: ID })).toMatchObject({ ok: false });
        expect(emailLogs()).toEqual([]);
    });
});
