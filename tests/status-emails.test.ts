// @vitest-environment node
/**
 * Which emails a status change asks for (P2-26): `queueStatusEmails` sends the entered status's
 * templates (minus any the caller skips) after the response, and nothing for a status without any.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
    after: vi.fn<(callback: () => unknown) => void>(),
    deliverStatusEmails: vi.fn(),
    deliverDifferenceReceipt: vi.fn(),
    deliverEmails: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: mocks.after }));
vi.mock("@/lib/registration/emailDelivery.server", () => ({
    deliverStatusEmails: mocks.deliverStatusEmails,
    deliverDifferenceReceipt: mocks.deliverDifferenceReceipt,
    deliverEmails: mocks.deliverEmails,
}));

import { queueStatusEmails } from "../src/lib/registration/statusEmails.server";
import { EMAILS_ON_ENTER, REGISTRATION_STATUSES } from "../src/lib/registration/status";

const ID = "11111111-1111-4111-8111-111111111111";

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

/** Runs whatever was handed to `after()`, as Next would once the response is sent. */
const runAfter = async () => {
    for (const [callback] of mocks.after.mock.calls) await callback();
};

describe("queueStatusEmails", () => {
    it.each(REGISTRATION_STATUSES)("sends the %s templates, and only after the response", async (status) => {
        vi.spyOn(console, "log").mockImplementation(() => {});
        queueStatusEmails(ID, status, "stripe-webhook");

        expect(mocks.deliverStatusEmails).not.toHaveBeenCalled();
        await runAfter();

        if (EMAILS_ON_ENTER[status].length === 0) {
            expect(mocks.after).not.toHaveBeenCalled();
        } else {
            expect(mocks.deliverStatusEmails).toHaveBeenCalledExactlyOnceWith(ID, [...EMAILS_ON_ENTER[status]]);
        }
    });

    it("leaves out the templates the caller skips", async () => {
        vi.spyOn(console, "log").mockImplementation(() => {});
        // a member who paid the difference: confirmed, but not a new registration and not a second receipt
        queueStatusEmails(ID, "confirmed", "stripe-webhook", ["admin_new_registration_alert", "payment_receipt"]);
        await runAfter();

        expect(mocks.deliverStatusEmails).toHaveBeenCalledExactlyOnceWith(ID, ["non_member_confirmation"]);
    });

    it("sends nothing when every template is skipped", () => {
        queueStatusEmails(ID, "approved", "admin", ["membership_approved"]);
        expect(mocks.after).not.toHaveBeenCalled();
    });

    it("logs the registration id and templates, never personal details", () => {
        const logged = vi.spyOn(console, "log").mockImplementation(() => {});
        queueStatusEmails(ID, "rejected", "admin");
        expect(logged).toHaveBeenCalledWith(`[admin] ${ID} is now rejected; sending membership_not_verified`);
    });
});
