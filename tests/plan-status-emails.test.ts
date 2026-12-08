// @vitest-environment node
/**
 * `planStatusEmails` (P2-26): a refund after a rejected membership skips "refund processed",
 * because "membership not verified" already said the refund was on its way. Every other status's
 * emails pass straight through.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/types/database";

vi.mock("server-only", () => ({}));

import { planStatusEmails } from "../src/lib/registration/emailDelivery.server";
import { EMAILS_ON_ENTER, REGISTRATION_STATUSES } from "../src/lib/registration/status";

const ID = "11111111-1111-4111-8111-111111111111";

/** A client whose audit log lookup answers with `result`, recording what it was asked. */
function fakeClient(result: { data: { id: number }[] | null; error: { code: string; message: string } | null }) {
    const calls: unknown[][] = [];
    const builder = {
        select: (...args: unknown[]) => (calls.push(["select", ...args]), builder),
        eq: (...args: unknown[]) => (calls.push(["eq", ...args]), builder),
        limit: (...args: unknown[]) => (calls.push(["limit", ...args]), Promise.resolve(result)),
    };
    const from = vi.fn((table: string) => (calls.push(["from", table]), builder));
    return { client: { from } as unknown as SupabaseClient<Database>, from, calls };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("planStatusEmails", () => {
    it.each(REGISTRATION_STATUSES.filter((status) => status !== "refunded"))(
        "passes the %s emails straight through, without a lookup",
        async (status) => {
            const { client, from } = fakeClient({ data: [], error: null });
            await expect(planStatusEmails(client, ID, EMAILS_ON_ENTER[status])).resolves.toEqual([...EMAILS_ON_ENTER[status]]);
            expect(from).not.toHaveBeenCalled();
        },
    );

    it("sends 'refund processed' for an ordinary refund", async () => {
        const { client, calls } = fakeClient({ data: [], error: null });
        await expect(planStatusEmails(client, ID, EMAILS_ON_ENTER.refunded)).resolves.toEqual(["refund_processed"]);
        expect(calls).toContainEqual(["from", "registration_audit_log"]);
        expect(calls).toContainEqual(["eq", "registration_id", ID]);
        expect(calls).toContainEqual(["eq", "action", "membership_rejected"]);
    });

    it("skips 'refund processed' when the refund comes from a rejected membership", async () => {
        const { client } = fakeClient({ data: [{ id: 1 }], error: null });
        await expect(planStatusEmails(client, ID, EMAILS_ON_ENTER.refunded)).resolves.toEqual([]);
    });

    it("still sends it if the rejection can't be checked (better two emails than none)", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const { client } = fakeClient({ data: null, error: { code: "57014", message: "statement timeout" } });
        await expect(planStatusEmails(client, ID, EMAILS_ON_ENTER.refunded)).resolves.toEqual(["refund_processed"]);
    });
});
