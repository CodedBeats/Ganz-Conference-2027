// @vitest-environment node
/**
 * `reject_membership` (P2-23a) against the local DB: who can call it, the statuses it acts on, the
 * reason and refund id in the audit entry, the refund webhook finishing it off, and the webhook
 * arriving first.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack. **Deletes every
 * local registration** before each test.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import { adminClient, anonClient, isDbMode, nonAdminClient, PERMISSION_DENIED, secretClient, type DbClient } from "./helpers";

let eventCounter = 0;
const eventId = () => `evt_test_reject_${Date.now()}_${++eventCounter}`;

const memberArgs = (): CreatePendingRegistrationArgs => ({
    p_membership_choice: "joining_member",
    p_ticket_option: "conference_workshop",
    p_quoted_tier: "early_bird",
    p_full_name: "Reject Tester",
    p_email: "reject.tester@example.com",
    p_dietary: ["none"],
    p_membership_name: "Reject Tester",
    p_membership_email: "reject.tester@example.com",
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: crypto.randomUUID().replaceAll("-", "").repeat(2),
    p_livemode: false,
});

describe.runIf(isDbMode)("reject_membership (local DB)", () => {
    let secret: DbClient;
    let admin: DbClient;
    let adminId = "";
    let nonAdmin: DbClient;
    let cleanupNonAdmin: () => Promise<void> = async () => {};

    const deleteAll = () => secret.from("registrations").delete().not("id", "is", null);

    const paidMember = async () => {
        const { data, error } = await secret.rpc("create_pending_registration", memberArgs());
        if (error || !data?.[0]) throw new Error(`create_pending_registration failed: ${error?.message}`);
        const id = data[0].registration_id;
        const paymentIntent = `pi_test_${crypto.randomUUID()}`;
        const paid = await secret
            .from("registrations")
            .update({ status: "awaiting_verification", stripe_payment_intent_id: paymentIntent, amount_paid_cents: data[0].price_cents, paid_at: new Date().toISOString() })
            .eq("id", id);
        if (paid.error) throw new Error(paid.error.message);
        return { id, paymentIntent, price: data[0].price_cents };
    };

    const refunded = (paymentIntent: string, amount: number) =>
        secret.rpc("apply_charge_refunded", {
            p_event_id: eventId(),
            p_event_created: new Date().toISOString(),
            p_livemode: false,
            p_charge_id: "ch_test_1",
            p_payment_intent: paymentIntent,
            p_amount_refunded: amount,
            p_currency: "aud",
        });

    const registration = async (id: string) => {
        const { data } = await secret.from("registrations").select("status, membership_decided_by, membership_decided_at, refunded_amount_cents").eq("id", id).single();
        return data;
    };

    const lastAudit = async (id: string) => {
        const { data } = await secret
            .from("registration_audit_log")
            .select("action, actor, actor_user_id, from_status, to_status, after, reason")
            .eq("registration_id", id)
            .order("id", { ascending: false })
            .limit(1)
            .single();
        return data;
    };

    const placesLeft = async () => {
        const { data } = await anonClient().rpc("workshop_places_left");
        return data;
    };

    beforeAll(async () => {
        secret = secretClient();
        admin = await adminClient();
        adminId = (await admin.auth.getUser()).data.user?.id ?? "";
        const user = await nonAdminClient();
        nonAdmin = user.client;
        cleanupNonAdmin = user.cleanup;
    });

    beforeEach(async () => {
        await deleteAll();
    });

    afterAll(async () => {
        await deleteAll();
        await cleanupNonAdmin();
    });

    it("rejects a member awaiting the check, with the reason and refund id, and releases the place", async () => {
        const { id } = await paidMember();
        const placesBefore = await placesLeft();

        const { data, error } = await admin.rpc("reject_membership", { p_registration_id: id, p_reason: "  Not a member  ", p_refund_id: "re_test_1" });

        expect(error).toBeNull();
        expect(data).toEqual([{ applied: true, status: "rejected" }]);
        expect(await registration(id)).toMatchObject({ status: "rejected", membership_decided_by: adminId, membership_decided_at: expect.any(String) });
        expect(await lastAudit(id)).toEqual({
            action: "membership_rejected",
            actor: "admin",
            actor_user_id: adminId,
            from_status: "awaiting_verification",
            to_status: "rejected",
            after: { status: "rejected", refund_id: "re_test_1" },
            reason: "Not a member",
        });
        expect(await placesLeft()).toBe((placesBefore ?? 0) + 1);
    });

    it("is finished off by the refund webhook: rejected, then refunded", async () => {
        const { id, paymentIntent, price } = await paidMember();
        await admin.rpc("reject_membership", { p_registration_id: id, p_refund_id: "re_test_2" });

        const { data } = await refunded(paymentIntent, price);

        expect(data?.[0]).toMatchObject({ result: "processed", entered_status: "refunded" });
        expect(await registration(id)).toMatchObject({ status: "refunded", refunded_amount_cents: price });
    });

    it("still records the decision when the refund webhook got there first", async () => {
        const { id, paymentIntent, price } = await paidMember();
        await refunded(paymentIntent, price);

        const { data } = await admin.rpc("reject_membership", { p_registration_id: id, p_reason: "Didn't join in time" });

        expect(data).toEqual([{ applied: true, status: "refunded" }]);
        expect(await registration(id)).toMatchObject({ status: "refunded", membership_decided_by: adminId });
        expect(await lastAudit(id)).toMatchObject({ action: "membership_rejected", from_status: null, to_status: null, reason: "Didn't join in time" });

        // a second reject on it changes nothing
        const again = await admin.rpc("reject_membership", { p_registration_id: id });
        expect(again.data).toEqual([{ applied: false, status: "refunded" }]);
    });

    it("does nothing for a registration that has moved on", async () => {
        const { id } = await paidMember();
        await admin.rpc("approve_membership", { p_registration_id: id });

        const { data } = await admin.rpc("reject_membership", { p_registration_id: id });

        expect(data).toEqual([{ applied: false, status: "approved" }]);
        expect((await lastAudit(id))?.action).toBe("membership_approved");
    });

    it("refuses a non-admin and anon, and a reason over 500 characters", async () => {
        const { id } = await paidMember();

        expect((await nonAdmin.rpc("reject_membership", { p_registration_id: id })).error).toMatchObject({ code: PERMISSION_DENIED, message: "not_admin" });
        expect((await anonClient().rpc("reject_membership", { p_registration_id: id })).error?.code).toBe(PERMISSION_DENIED);

        const tooLong = await admin.rpc("reject_membership", { p_registration_id: id, p_reason: "x".repeat(501) });
        expect(tooLong.error?.code).toBe("23514");
        expect((await registration(id))?.status).toBe("awaiting_verification");
    });

    it("says not_found for an id that doesn't exist", async () => {
        const { error } = await admin.rpc("reject_membership", { p_registration_id: crypto.randomUUID() });
        expect(error).toMatchObject({ code: "P0001", message: "not_found" });
    });
});
