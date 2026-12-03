// @vitest-environment node
/**
 * `update_attendee_details` (P2-24): GANZ change who a ticket is for, or correct a name or email.
 *
 * Skipped in normal runs. Run with `npm run test:db`. Creates its own registrations and deletes them
 * afterwards.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import { adminClient, anonClient, isDbMode, nonAdminClient, PERMISSION_DENIED, secretClient, type DbClient } from "./helpers";

const args = (overrides: Partial<CreatePendingRegistrationArgs> = {}): CreatePendingRegistrationArgs => ({
    p_membership_choice: "current_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Original Person",
    p_email: "original@example.com",
    p_dietary: ["none"],
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: crypto.randomUUID().replaceAll("-", "").repeat(2),
    p_livemode: false,
    p_membership_name: "Original Person",
    p_membership_email: "original@example.com",
    ...overrides,
});

describe.runIf(isDbMode)("update_attendee_details (local DB)", () => {
    let secret: DbClient;
    let admin: DbClient;
    let adminId: string;
    let registrationId: string;
    const created: string[] = [];

    const update = (client: DbClient, fullName: string, email: string, reason?: string) =>
        client.rpc("update_attendee_details", {
            p_registration_id: registrationId,
            p_full_name: fullName,
            p_email: email,
            ...(reason && { p_reason: reason }),
        });

    const current = async () => {
        const { data } = await secret
            .from("registrations")
            .select("full_name, email, membership_name, membership_email, price_cents, status")
            .eq("id", registrationId)
            .single();
        return data;
    };

    const auditEntries = async () => {
        const { data } = await secret
            .from("registration_audit_log")
            .select("actor, actor_user_id, action, from_status, to_status, before, after, reason")
            .eq("registration_id", registrationId)
            .eq("action", "attendee_details_corrected");
        return data ?? [];
    };

    beforeAll(async () => {
        secret = secretClient();
        admin = await adminClient();
        adminId = (await admin.auth.getUser()).data.user?.id ?? "";
    });

    beforeEach(async () => {
        const { data, error } = await secret.rpc("create_pending_registration", args());
        if (error || !data[0]) throw new Error(`couldn't create a registration: ${error?.message}`);
        registrationId = data[0].registration_id;
        created.push(registrationId);
        await secret
            .from("registrations")
            .update({
                status: "awaiting_verification",
                amount_paid_cents: 48500,
                paid_at: new Date().toISOString(),
                stripe_payment_intent_id: `pi_test_${crypto.randomUUID().slice(0, 8)}`,
                stripe_checkout_session_id: `cs_test_${crypto.randomUUID()}`,
            })
            .eq("id", registrationId);
    });

    afterAll(async () => {
        await secret.from("registrations").delete().in("id", created);
    });

    it("transfers the ticket, keeping the payment and the membership details GANZ checked", async () => {
        const { data, error } = await update(admin, "  New Person ", " New.Person@Example.com ", "Transferred at their written request");
        expect(error).toBeNull();
        expect(data).toEqual([{ applied: true, status: "awaiting_verification" }]);

        expect(await current()).toEqual({
            full_name: "New Person",
            email: "new.person@example.com",
            membership_name: "Original Person",
            membership_email: "original@example.com",
            price_cents: 48500,
            status: "awaiting_verification",
        });
        expect(await auditEntries()).toEqual([
            {
                actor: "admin",
                actor_user_id: adminId,
                action: "attendee_details_corrected",
                from_status: null,
                to_status: null,
                before: { full_name: "Original Person", email: "original@example.com" },
                after: { full_name: "New Person", email: "new.person@example.com" },
                reason: "Transferred at their written request",
            },
        ]);
    });

    it("records only what changed", async () => {
        await update(admin, "Original Person", "fixed@example.com");
        expect(await auditEntries()).toEqual([
            expect.objectContaining({ before: { email: "original@example.com" }, after: { email: "fixed@example.com" }, reason: null }),
        ]);
    });

    it("writes nothing when nothing changed", async () => {
        const { data } = await update(admin, " Original Person", "ORIGINAL@example.com");
        expect(data).toEqual([{ applied: false, status: "awaiting_verification" }]);
        expect(await auditEntries()).toEqual([]);
    });

    it("refuses a registration that was never paid", async () => {
        const unpaid = await secret
            .from("registrations")
            .update({ status: "pending_payment", amount_paid_cents: null, paid_at: null, stripe_payment_intent_id: null })
            .eq("id", registrationId);
        expect(unpaid.error).toBeNull();
        const { error } = await update(admin, "New Person", "new@example.com");
        expect(error?.message).toBe("not_paid");
    });

    it("refuses a blank name or email, and an email the table doesn't accept", async () => {
        expect((await update(admin, "   ", "new@example.com")).error?.message).toBe("invalid_details");
        expect((await update(admin, "New Person", "")).error?.message).toBe("invalid_details");
        expect((await update(admin, "New Person", "not-an-email")).error?.code).toBe("23514");
        expect((await current())?.full_name).toBe("Original Person");
    });

    it("can only be called by the admin", async () => {
        expect((await update(anonClient(), "X", "x@example.com")).error?.code).toBe(PERMISSION_DENIED);

        const { client, cleanup } = await nonAdminClient();
        try {
            expect((await update(client, "X", "x@example.com")).error).toMatchObject({ code: PERMISSION_DENIED, message: "not_admin" });
        } finally {
            await cleanup();
        }
        expect((await current())?.full_name).toBe("Original Person");
    });

    it("can't be done with a direct update by the admin", async () => {
        const { error } = await admin.from("registrations").update({ full_name: "Sneaky" }).eq("id", registrationId);
        expect(error?.code).toBe(PERMISSION_DENIED);
    });
});
