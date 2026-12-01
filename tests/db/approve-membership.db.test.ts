// @vitest-environment node
/**
 * `approve_membership` (P2-22) against the local DB: who can call it, which statuses it moves,
 * that a repeat or concurrent approve is a no-op, and the audit entry it writes.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack. **Deletes every
 * local registration** before each test, like `registrations.db.test.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import type { RegistrationStatus } from "../../src/lib/registration/status";
import { adminClient, anonClient, isDbMode, nonAdminClient, PERMISSION_DENIED, secretClient, type DbClient } from "./helpers";

const memberArgs = (): CreatePendingRegistrationArgs => ({
    p_membership_choice: "current_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Approve Tester",
    p_email: "approve.tester@example.com",
    p_dietary: ["none"],
    p_membership_name: "Approve Tester",
    p_membership_email: "approve.tester@example.com",
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: crypto.randomUUID().replaceAll("-", "").repeat(2),
    p_livemode: false,
});

describe.runIf(isDbMode)("approve_membership (local DB)", () => {
    let secret: DbClient;
    let admin: DbClient;
    let adminId = "";
    let nonAdmin: DbClient;
    let cleanupNonAdmin: () => Promise<void> = async () => {};

    const deleteAllRegistrations = () => secret.from("registrations").delete().not("id", "is", null);

    /** A paid member registration in `status` (setup only, with the secret key). */
    const seedMember = async (status: Extract<RegistrationStatus, "awaiting_verification" | "cancelled"> = "awaiting_verification") => {
        const { data, error } = await secret.rpc("create_pending_registration", memberArgs());
        if (error || !data?.[0]) throw new Error(`create_pending_registration failed: ${error?.message}`);
        const id = data[0].registration_id;
        const paid = await secret
            .from("registrations")
            .update({
                status,
                stripe_payment_intent_id: `pi_test_${id}`,
                amount_paid_cents: data[0].price_cents,
                paid_at: new Date().toISOString(),
                ...(status === "cancelled" ? { cancelled_at: new Date().toISOString() } : {}),
            })
            .eq("id", id);
        if (paid.error) throw new Error(paid.error.message);
        return id;
    };

    const registration = async (id: string) => {
        const { data } = await secret.from("registrations").select("status, membership_decided_at, membership_decided_by").eq("id", id).single();
        return data;
    };

    const auditActions = async (id: string) => {
        const { data } = await secret
            .from("registration_audit_log")
            .select("action, actor, actor_user_id, from_status, to_status, before, after")
            .eq("registration_id", id)
            .order("id");
        return data ?? [];
    };

    beforeAll(async () => {
        secret = secretClient();
        admin = await adminClient();
        const { data } = await admin.auth.getUser();
        adminId = data.user?.id ?? "";
        const user = await nonAdminClient();
        nonAdmin = user.client;
        cleanupNonAdmin = user.cleanup;
    });

    beforeEach(async () => {
        await deleteAllRegistrations();
    });

    afterAll(async () => {
        await deleteAllRegistrations();
        await cleanupNonAdmin();
    });

    it("approves a member awaiting the check and records who did it", async () => {
        const id = await seedMember();

        const { data, error } = await admin.rpc("approve_membership", { p_registration_id: id });

        expect(error).toBeNull();
        expect(data).toEqual([{ applied: true, status: "approved" }]);
        expect(await registration(id)).toMatchObject({ status: "approved", membership_decided_by: adminId, membership_decided_at: expect.any(String) });
        expect((await auditActions(id)).at(-1)).toEqual({
            action: "membership_approved",
            actor: "admin",
            actor_user_id: adminId,
            from_status: "awaiting_verification",
            to_status: "approved",
            before: { status: "awaiting_verification" },
            after: { status: "approved" },
        });
    });

    it("does nothing on a second approve and reports the current status", async () => {
        const id = await seedMember();
        await admin.rpc("approve_membership", { p_registration_id: id });
        const entries = (await auditActions(id)).length;

        const { data, error } = await admin.rpc("approve_membership", { p_registration_id: id });

        expect(error).toBeNull();
        expect(data).toEqual([{ applied: false, status: "approved" }]);
        expect(await auditActions(id)).toHaveLength(entries);
    });

    it("lets only one of two simultaneous approvals through", async () => {
        const id = await seedMember();

        const results = await Promise.all([
            admin.rpc("approve_membership", { p_registration_id: id }),
            admin.rpc("approve_membership", { p_registration_id: id }),
        ]);

        expect(results.map((result) => result.data?.[0]?.applied).sort()).toEqual([false, true]);
        expect((await auditActions(id)).filter((entry) => entry.action === "membership_approved")).toHaveLength(1);
    });

    it("won't approve a registration that isn't awaiting the check", async () => {
        const id = await seedMember("cancelled");

        const { data } = await admin.rpc("approve_membership", { p_registration_id: id });

        expect(data).toEqual([{ applied: false, status: "cancelled" }]);
        expect(await registration(id)).toMatchObject({ status: "cancelled", membership_decided_by: null });
    });

    it("refuses a signed-in non-admin and anon", async () => {
        const id = await seedMember();

        const asNonAdmin = await nonAdmin.rpc("approve_membership", { p_registration_id: id });
        expect(asNonAdmin.error).toMatchObject({ code: PERMISSION_DENIED, message: "not_admin" });

        const asAnon = await anonClient().rpc("approve_membership", { p_registration_id: id });
        expect(asAnon.error?.code).toBe(PERMISSION_DENIED);

        expect(await registration(id)).toMatchObject({ status: "awaiting_verification" });
    });

    it("says not_found for an id that doesn't exist", async () => {
        const { error } = await admin.rpc("approve_membership", { p_registration_id: crypto.randomUUID() });
        expect(error).toMatchObject({ code: "P0001", message: "not_found" });
    });
});
