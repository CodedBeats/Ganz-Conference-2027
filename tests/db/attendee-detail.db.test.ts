// @vitest-environment node
/**
 * The admin attendee detail page's reads (`selectAttendeeDetail`) and the shared audit helper
 * (`write_registration_audit`) against the local DB.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack. **Deletes every
 * local registration** before and after, like `registrations.db.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { selectAttendeeDetail } from "../../src/lib/registration/attendeeDetail.server";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import { adminClient, anonClient, isDbMode, nonAdminClient, PERMISSION_DENIED, secretClient, type DbClient } from "./helpers";

const args = (overrides: Partial<CreatePendingRegistrationArgs> = {}): CreatePendingRegistrationArgs => ({
    p_membership_choice: "current_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Detail Tester",
    p_email: "detail.tester@example.com",
    p_dietary: ["vegan"],
    p_dietary_details: "No nuts",
    p_access_requirements: "Step-free access",
    p_membership_name: "Detail T. Tester",
    p_membership_email: "detail@work.example.com",
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: crypto.randomUUID().replaceAll("-", "").repeat(2),
    p_livemode: false,
    ...overrides,
});

const auditArgs = (registrationId: string) => ({
    p_registration_id: registrationId,
    p_actor: "system" as const,
    p_action: "registration_created" as const,
    p_from_status: "pending_payment" as const,
    p_to_status: "pending_payment" as const,
});

describe.runIf(isDbMode)("attendee detail (local DB)", () => {
    let secret: DbClient;
    let admin: DbClient;
    let nonAdmin: DbClient;
    let cleanupNonAdmin: () => Promise<void> = async () => {};
    let registrationId = "";

    const deleteAllRegistrations = () => secret.from("registrations").delete().not("id", "is", null);

    beforeAll(async () => {
        secret = secretClient();
        admin = await adminClient();
        const user = await nonAdminClient();
        nonAdmin = user.client;
        cleanupNonAdmin = user.cleanup;

        await deleteAllRegistrations();
        const { data, error } = await secret.rpc("create_pending_registration", args());
        if (error || !data?.[0]) throw new Error(`create_pending_registration failed: ${error?.message}`);
        registrationId = data[0].registration_id;

        // Paid as a member, the way the webhook leaves it (setup only)
        const paid = await secret
            .from("registrations")
            .update({
                status: "awaiting_verification",
                stripe_payment_intent_id: `pi_test_${registrationId}`,
                amount_paid_cents: data[0].price_cents,
                paid_at: new Date().toISOString(),
            })
            .eq("id", registrationId);
        if (paid.error) throw new Error(paid.error.message);

        const flagged = await secret.from("stripe_events").insert({
            id: `evt_test_${crypto.randomUUID().replaceAll("-", "")}`,
            type: "charge.refunded",
            stripe_created_at: new Date().toISOString(),
            livemode: false,
            outcome: "needs_review",
            detail: "partial_refund",
            registration_id: registrationId,
        });
        if (flagged.error) throw new Error(flagged.error.message);
    });

    afterAll(async () => {
        await deleteAllRegistrations();
        await secret.from("stripe_events").delete().like("id", "evt_test_%");
        await cleanupNonAdmin();
    });

    it("shows the admin the registration, its private answers, history and Stripe flags", async () => {
        const result = await selectAttendeeDetail(admin, registrationId);
        if (!result.ok) throw new Error(`expected ok, got ${result.reason}`);

        expect(result.detail).toMatchObject({
            name: "Detail Tester",
            status: "awaiting_verification",
            isTest: true,
            membershipCheck: { membershipName: "Detail T. Tester", membershipEmail: "detail@work.example.com" },
            payment: { paymentIntentId: `pi_test_${registrationId}` },
            privateAnswers: { dietary: ["Vegan"], dietaryDetails: "No nuts", accessRequirements: "Step-free access" },
        });
        expect(result.timeline.map((entry) => entry.action)).toEqual(["registration_created"]);
        expect(result.reviewFlags).toHaveLength(1);
    });

    it("is not found for a missing or malformed id", async () => {
        expect(await selectAttendeeDetail(admin, crypto.randomUUID())).toEqual({ ok: false, reason: "not_found" });
        expect(await selectAttendeeDetail(admin, "nope")).toEqual({ ok: false, reason: "not_found" });
    });

    it("shows a logged-in non-admin nothing (RLS)", async () => {
        expect(await selectAttendeeDetail(nonAdmin, registrationId)).toEqual({ ok: false, reason: "not_found" });
    });

    it("fails closed for anon, who can't read registrations at all", async () => {
        expect(await selectAttendeeDetail(anonClient(), registrationId)).toEqual({ ok: false, reason: "error" });
    });

    it("lets nobody call the audit helper directly, not even the admin", async () => {
        for (const client of [anonClient(), nonAdmin, admin]) {
            const { error } = await client.rpc("write_registration_audit", auditArgs(registrationId));
            expect(error?.code).toBe(PERMISSION_DENIED);
        }

        const { count } = await secret
            .from("registration_audit_log")
            .select("id", { count: "exact", head: true })
            .eq("registration_id", registrationId);
        expect(count).toBe(1);
    });

    it("writes an entry with a trimmed reason when called from trusted code", async () => {
        const { data: id, error } = await secret.rpc("write_registration_audit", {
            ...auditArgs(registrationId),
            p_reason: "  Checked by phone  ",
        });
        expect(error).toBeNull();

        const { data } = await secret.from("registration_audit_log").select("reason, actor_user_id, before, after").eq("id", id!).single();
        expect(data).toEqual({ reason: "Checked by phone", actor_user_id: null, before: {}, after: {} });

        const blank = await secret.rpc("write_registration_audit", { ...auditArgs(registrationId), p_reason: "   " });
        const { data: blankRow } = await secret.from("registration_audit_log").select("reason").eq("id", blank.data!).single();
        expect(blankRow?.reason).toBeNull();
    });

    it("refuses an admin entry with no signed-in admin behind it", async () => {
        const { error } = await secret.rpc("write_registration_audit", { ...auditArgs(registrationId), p_actor: "admin" });
        // registration_audit_log_admin_user: an admin entry must carry the admin's user id
        expect(error?.code).toBe("23514");
    });
});
