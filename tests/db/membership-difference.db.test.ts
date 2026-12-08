// @vitest-environment node
/**
 * Paying the difference (P2-23b) against the local database: the quote, recording a link, the
 * webhook converting the registration (or flagging a late payment), an expired link, and refunds
 * across both of a converted registration's charges.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack. **Deletes every
 * local registration** before each test.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import type { Database } from "../../src/types/database";
import { adminClient, anonClient, isDbMode, nonAdminClient, PERMISSION_DENIED, secretClient, type DbClient } from "./helpers";

type Functions = Database["public"]["Functions"];
type DifferenceCompletedArgs = Functions["apply_difference_completed"]["Args"];

let eventCounter = 0;
const eventId = () => `evt_test_difference_${Date.now()}_${++eventCounter}`;
const sessionId = () => `cs_test_${crypto.randomUUID().replaceAll("-", "")}`;

const memberArgs = (overrides: Partial<CreatePendingRegistrationArgs> = {}): CreatePendingRegistrationArgs => ({
    p_membership_choice: "current_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Difference Tester",
    p_email: "difference.tester@example.com",
    p_dietary: ["none"],
    p_membership_name: "Difference Tester",
    p_membership_email: "difference@work.example.com",
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: crypto.randomUUID().replaceAll("-", "").repeat(2),
    p_livemode: false,
    ...overrides,
});

describe.runIf(isDbMode)("paying the difference (local DB)", () => {
    let secret: DbClient;
    let admin: DbClient;
    let nonAdmin: DbClient;
    let cleanupNonAdmin: () => Promise<void> = async () => {};
    let memberPrice = 0;
    let nonMemberPrice = 0;

    const deleteAll = () => secret.from("registrations").delete().not("id", "is", null);

    const priceOf = async (audience: "member" | "non_member") => {
        const { data, error } = await secret
            .from("ticket_prices")
            .select("amount_cents")
            .eq("ticket_option", "conference_only")
            .eq("tier", "early_bird")
            .eq("audience", audience)
            .single();
        if (error) throw new Error(error.message);
        return data.amount_cents;
    };

    /** A member who has paid and is awaiting the check, paid the way the webhook records it. */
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
        return { id, paymentIntent };
    };

    const recordLink = (id: string, overrides: Partial<Functions["record_difference_checkout"]["Args"]> = {}) =>
        admin.rpc("record_difference_checkout", {
            p_registration_id: id,
            p_session_id: sessionId(),
            p_checkout_url: "https://checkout.stripe.com/c/pay/cs_test",
            p_amount_cents: nonMemberPrice - memberPrice,
            p_expires_at: new Date(Date.now() + 23 * 3_600_000).toISOString(),
            p_livemode: false,
            ...overrides,
        });

    const openLink = async (id: string) => {
        const { data } = await secret.from("membership_difference_payments").select("*").eq("registration_id", id).eq("status", "open").single();
        if (!data) throw new Error("no open link");
        return data;
    };

    const differenceCompleted = async (overrides: Partial<DifferenceCompletedArgs> & Pick<DifferenceCompletedArgs, "p_registration_id" | "p_session_id">) => {
        const { data, error } = await secret.rpc("apply_difference_completed", {
            p_event_id: eventId(),
            p_event_created: new Date().toISOString(),
            p_livemode: false,
            p_payment_intent: `pi_test_${crypto.randomUUID()}`,
            p_amount_total: nonMemberPrice - memberPrice,
            p_currency: "aud",
            p_payment_status: "paid",
            ...overrides,
        });
        if (error) throw new Error(`apply_difference_completed failed: ${error.message}`);
        return data[0];
    };

    const refunded = async (paymentIntent: string, amount: number) => {
        const { data, error } = await secret.rpc("apply_charge_refunded", {
            p_event_id: eventId(),
            p_event_created: new Date().toISOString(),
            p_livemode: false,
            p_charge_id: "ch_test_1",
            p_payment_intent: paymentIntent,
            p_amount_refunded: amount,
            p_currency: "aud",
        });
        if (error) throw new Error(`apply_charge_refunded failed: ${error.message}`);
        return data[0];
    };

    const registration = async (id: string) => {
        const { data } = await secret.from("registrations").select("*").eq("id", id).single();
        if (!data) throw new Error("registration missing");
        return data;
    };

    const auditActions = async (id: string) => {
        const { data } = await secret.from("registration_audit_log").select("action, actor, from_status, to_status, after").eq("registration_id", id).order("id");
        return data ?? [];
    };

    beforeAll(async () => {
        secret = secretClient();
        admin = await adminClient();
        const user = await nonAdminClient();
        nonAdmin = user.client;
        cleanupNonAdmin = user.cleanup;
        memberPrice = await priceOf("member");
        nonMemberPrice = await priceOf("non_member");
    });

    beforeEach(async () => {
        await deleteAll();
    });

    afterAll(async () => {
        await deleteAll();
        await cleanupNonAdmin();
    });

    describe("the quote", () => {
        it("is the non-member price at the registration's own tier, minus what they paid", async () => {
            const { id } = await paidMember();
            const { data, error } = await admin.rpc("membership_difference_quote", { p_registration_id: id });
            expect(error).toBeNull();
            expect(data).toEqual([{ amount_cents: nonMemberPrice - memberPrice, full_price_cents: nonMemberPrice, previous_links: 0 }]);
        });

        it("ignores the tier on sale now", async () => {
            const { id } = await paidMember();
            const { data: settings } = await secret.from("registration_settings").select("current_tier").single();
            await secret.from("registration_settings").update({ current_tier: "full" }).not("id", "is", null);
            try {
                const { data } = await admin.rpc("membership_difference_quote", { p_registration_id: id });
                expect(data?.[0]?.full_price_cents).toBe(nonMemberPrice);
            } finally {
                await secret.from("registration_settings").update({ current_tier: settings?.current_tier ?? "early_bird" }).not("id", "is", null);
            }
        });

        it("is only for a registration awaiting the check, and only for admins", async () => {
            const { id } = await paidMember();
            const asNonAdmin = await nonAdmin.rpc("membership_difference_quote", { p_registration_id: id });
            expect(asNonAdmin.error).toMatchObject({ code: PERMISSION_DENIED, message: "not_admin" });

            await admin.rpc("approve_membership", { p_registration_id: id });
            const afterApproval = await admin.rpc("membership_difference_quote", { p_registration_id: id });
            expect(afterApproval.error?.message).toBe("not_awaiting_verification");
        });
    });

    describe("recording a link", () => {
        it("saves the link with the full price and audits it", async () => {
            const { id } = await paidMember();
            const { error } = await recordLink(id);
            expect(error).toBeNull();

            expect(await openLink(id)).toMatchObject({ amount_cents: nonMemberPrice - memberPrice, full_price_cents: nonMemberPrice, livemode: false });
            expect((await auditActions(id)).at(-1)).toMatchObject({
                action: "difference_requested",
                actor: "admin",
                after: { difference_cents: nonMemberPrice - memberPrice, link_expires_at: expect.any(String) },
            });
        });

        it("allows only one open link, the quoted amount and the registration's mode", async () => {
            const { id } = await paidMember();
            await recordLink(id);

            expect((await recordLink(id)).error?.message).toBe("link_already_open");
            expect((await recordLink(id, { p_amount_cents: 1 })).error?.message).toBe("amount_changed");
            expect((await recordLink(id, { p_livemode: true })).error?.message).toBe("livemode_mismatch");
        });

        it("can't be written by anyone directly", async () => {
            const { id } = await paidMember();
            const row = {
                registration_id: id,
                checkout_session_id: sessionId(),
                checkout_url: "https://x",
                amount_cents: 1,
                full_price_cents: 2,
                expires_at: new Date().toISOString(),
                livemode: false,
                created_by: id,
            };
            for (const client of [anonClient(), admin, nonAdmin]) {
                const { error } = await client.from("membership_difference_payments").insert(row);
                expect(error?.code).toBe(PERMISSION_DENIED);
            }
            const { data } = await nonAdmin.from("membership_difference_payments").select("id");
            expect(data).toEqual([]);
        });

        it("can't be read by anon", async () => {
            const { id } = await paidMember();
            expect((await recordLink(id)).error).toBeNull();

            const { error } = await anonClient().from("membership_difference_payments").select("id");
            expect(error?.code).toBe(PERMISSION_DENIED);
        });
    });

    describe("the webhook", () => {
        it("converts the registration to non-member and confirms it once the difference is paid", async () => {
            const { id } = await paidMember();
            await recordLink(id);
            const link = await openLink(id);

            const result = await differenceCompleted({ p_registration_id: id, p_session_id: link.checkout_session_id, p_payment_intent: "pi_test_difference_1" });

            expect(result).toEqual({ result: "processed", review_detail: null, entered_status: "confirmed" });
            expect(await registration(id)).toMatchObject({
                status: "confirmed",
                membership_choice: "non_member",
                audience: "non_member",
                price_cents: nonMemberPrice,
                amount_paid_cents: nonMemberPrice,
                converted_to_non_member_at: expect.any(String),
                // kept as the record of what GANZ checked
                membership_name: "Difference Tester",
            });
            const { data: paidLink } = await secret.from("membership_difference_payments").select("status, payment_intent_id").eq("id", link.id).single();
            expect(paidLink).toEqual({ status: "paid", payment_intent_id: "pi_test_difference_1" });
            expect((await auditActions(id)).at(-1)).toMatchObject({
                action: "converted_to_non_member",
                actor: "stripe_webhook",
                from_status: "awaiting_verification",
                to_status: "confirmed",
            });
        });

        it("records but doesn't apply a payment that lands after GANZ approved", async () => {
            const { id } = await paidMember();
            await recordLink(id);
            const link = await openLink(id);
            await admin.rpc("approve_membership", { p_registration_id: id });

            const result = await differenceCompleted({ p_registration_id: id, p_session_id: link.checkout_session_id });

            expect(result).toEqual({ result: "needs_review", review_detail: "transition_not_allowed", entered_status: null });
            expect(await registration(id)).toMatchObject({
                status: "approved",
                membership_choice: "current_member",
                price_cents: memberPrice,
                amount_paid_cents: nonMemberPrice,
            });
        });

        it("flags a wrong amount or an unknown session, changing nothing", async () => {
            const { id } = await paidMember();
            await recordLink(id);
            const link = await openLink(id);

            expect(await differenceCompleted({ p_registration_id: id, p_session_id: link.checkout_session_id, p_amount_total: 1 })).toMatchObject({
                result: "needs_review",
                review_detail: "amount_mismatch",
            });
            expect(await differenceCompleted({ p_registration_id: id, p_session_id: sessionId() })).toMatchObject({
                result: "needs_review",
                review_detail: "session_mismatch",
            });
            expect((await registration(id)).status).toBe("awaiting_verification");
        });

        it("treats a replay as a duplicate", async () => {
            const { id } = await paidMember();
            await recordLink(id);
            const link = await openLink(id);
            const args = { p_event_id: eventId(), p_registration_id: id, p_session_id: link.checkout_session_id, p_payment_intent: "pi_test_replay" };

            await differenceCompleted(args);
            expect(await differenceCompleted(args)).toMatchObject({ result: "duplicate" });
            // the same payment under a new event id changes nothing either
            expect(await differenceCompleted({ ...args, p_event_id: eventId() })).toMatchObject({ result: "processed", entered_status: null });
            expect((await registration(id)).amount_paid_cents).toBe(nonMemberPrice);
        });

        it("marks an expired link without touching the status, and allows a new one", async () => {
            const { id } = await paidMember();
            await recordLink(id);
            const link = await openLink(id);

            const { data, error } = await secret.rpc("apply_difference_expired", {
                p_event_id: eventId(),
                p_event_created: new Date().toISOString(),
                p_livemode: false,
                p_registration_id: id,
                p_session_id: link.checkout_session_id,
            });
            expect(error).toBeNull();
            expect(data?.[0]).toMatchObject({ result: "processed", entered_status: null });
            expect((await registration(id)).status).toBe("awaiting_verification");
            expect((await auditActions(id)).at(-1)).toMatchObject({ action: "difference_link_expired", actor: "stripe_webhook" });

            expect((await recordLink(id)).error).toBeNull();
            const { data: quote } = await admin.rpc("membership_difference_quote", { p_registration_id: id });
            expect(quote?.[0]?.previous_links).toBe(2);
        });
    });

    describe("refunds after a conversion", () => {
        it("tracks each charge separately and is refunded only once both are", async () => {
            const { id, paymentIntent } = await paidMember();
            await recordLink(id);
            const link = await openLink(id);
            await differenceCompleted({ p_registration_id: id, p_session_id: link.checkout_session_id, p_payment_intent: "pi_test_difference_refund" });
            const difference = nonMemberPrice - memberPrice;

            // the original charge in full: still the difference to go
            expect(await refunded(paymentIntent, memberPrice)).toMatchObject({ result: "needs_review", review_detail: "partial_refund" });
            expect(await registration(id)).toMatchObject({ status: "confirmed", refunded_amount_cents: memberPrice });

            // a replay of the original's total doesn't count twice
            expect(await refunded(paymentIntent, memberPrice)).toMatchObject({ result: "processed" });
            expect((await registration(id)).refunded_amount_cents).toBe(memberPrice);

            // the difference charge in full: everything is back
            expect(await refunded("pi_test_difference_refund", difference)).toMatchObject({ result: "processed", entered_status: "refunded" });
            expect(await registration(id)).toMatchObject({ status: "refunded", refunded_amount_cents: nonMemberPrice });

            const { data: refundedLink } = await secret.from("membership_difference_payments").select("refunded_amount_cents").eq("id", link.id).single();
            expect(refundedLink?.refunded_amount_cents).toBe(difference);
        });

        it("refuses a refund bigger than the charge it's for", async () => {
            const { id } = await paidMember();
            await recordLink(id);
            const link = await openLink(id);
            await differenceCompleted({ p_registration_id: id, p_session_id: link.checkout_session_id, p_payment_intent: "pi_test_difference_big" });

            expect(await refunded("pi_test_difference_big", nonMemberPrice)).toMatchObject({ result: "needs_review", review_detail: "amount_mismatch" });
        });

        it("still refunds a member who never converted in one go", async () => {
            const { id, paymentIntent } = await paidMember();
            expect(await refunded(paymentIntent, memberPrice)).toMatchObject({ result: "processed", entered_status: "refunded" });
            expect((await registration(id)).refunded_amount_cents).toBe(memberPrice);
        });
    });
});
