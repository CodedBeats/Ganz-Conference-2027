// @vitest-environment node
/**
 * Checkout and Stripe fulfilment against the local database (P2-15, P2-17): the double-submit
 * guard, the transition table matching `status.ts`, and every webhook function - including
 * replays, out-of-order events and mismatches.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack. **Deletes every
 * local registration** before each test.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import { AUDIT_ACTORS } from "../../src/lib/registration/audit";
import { CHECKOUT_REUSE_MIN_MINUTES } from "../../src/lib/registration/config";
import { REGISTRATION_STATUSES, resolveTransition, TRANSITIONS } from "../../src/lib/registration/status";
import type { Database } from "../../src/types/database";
import { adminClient, anonClient, isDbMode, nonAdminClient, PERMISSION_DENIED, secretClient, type DbClient } from "./helpers";

type Functions = Database["public"]["Functions"];
type CompletedArgs = Functions["apply_checkout_completed"]["Args"];
type ExpiredArgs = Functions["apply_checkout_expired"]["Args"];
type RefundedArgs = Functions["apply_charge_refunded"]["Args"];

const uniqueDedupeKey = () => crypto.randomUUID().replaceAll("-", "").repeat(2);

const args = (overrides: Partial<CreatePendingRegistrationArgs> = {}): CreatePendingRegistrationArgs => ({
    p_membership_choice: "non_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Test Attendee",
    p_email: "test.attendee@example.com",
    p_dietary: ["none"],
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: uniqueDedupeKey(),
    p_livemode: false,
    ...overrides,
});

const memberArgs = (overrides: Partial<CreatePendingRegistrationArgs> = {}) =>
    args({ p_membership_choice: "current_member", p_membership_name: "Test Member", p_membership_email: "member@example.com", ...overrides });

let eventCounter = 0;
const eventId = () => `evt_test_fulfil_${Date.now()}_${++eventCounter}`;

describe.runIf(isDbMode)("checkout and Stripe fulfilment (local DB)", () => {
    let secret: DbClient;

    const createPending = async (overrides: Partial<CreatePendingRegistrationArgs> = {}) => {
        const { data, error } = await secret.rpc("create_pending_registration", args(overrides));
        if (error || !data?.[0]) throw new Error(`create_pending_registration failed: ${error?.message}`);
        return data[0];
    };

    /** A pending registration with a saved Checkout Session, as `startCheckout` leaves it. */
    const createWithSession = async (overrides: Partial<CreatePendingRegistrationArgs> = {}, sessionId = `cs_test_${crypto.randomUUID()}`) => {
        const created = await createPending(overrides);
        await secret.from("registrations").update({ stripe_checkout_session_id: sessionId }).eq("id", created.registration_id);
        return { ...created, sessionId };
    };

    const registration = async (id: string) => {
        const { data, error } = await secret.from("registrations").select("*").eq("id", id).single();
        if (error) throw new Error(error.message);
        return data;
    };

    const auditActions = async (id: string) => {
        const { data } = await secret.from("registration_audit_log").select("action, actor, from_status, to_status, stripe_event_id").eq("registration_id", id).order("id");
        return data ?? [];
    };

    const stripeEvent = async (id: string) => {
        const { data } = await secret.from("stripe_events").select("*").eq("id", id).maybeSingle();
        return data;
    };

    const completed = async (overrides: Partial<CompletedArgs> & Pick<CompletedArgs, "p_registration_id" | "p_session_id">) => {
        const { data, error } = await secret.rpc("apply_checkout_completed", {
            p_event_id: eventId(),
            p_event_created: new Date().toISOString(),
            p_livemode: false,
            p_payment_intent: `pi_test_${crypto.randomUUID()}`,
            p_amount_total: 63500,
            p_currency: "aud",
            p_payment_status: "paid",
            ...overrides,
        });
        if (error) throw new Error(`apply_checkout_completed failed: ${error.message}`);
        return data[0];
    };

    const expired = async (overrides: Partial<ExpiredArgs> & Pick<ExpiredArgs, "p_registration_id" | "p_session_id">) => {
        const { data, error } = await secret.rpc("apply_checkout_expired", {
            p_event_id: eventId(),
            p_event_created: new Date().toISOString(),
            p_livemode: false,
            ...overrides,
        });
        if (error) throw new Error(`apply_checkout_expired failed: ${error.message}`);
        return data[0];
    };

    const refunded = async (overrides: Partial<RefundedArgs> & Pick<RefundedArgs, "p_payment_intent" | "p_amount_refunded">) => {
        const { data, error } = await secret.rpc("apply_charge_refunded", {
            p_event_id: eventId(),
            p_event_created: new Date().toISOString(),
            p_livemode: false,
            p_charge_id: "ch_test_1",
            p_currency: "aud",
            ...overrides,
        });
        if (error) throw new Error(`apply_charge_refunded failed: ${error.message}`);
        return data[0];
    };

    /** A non-member registration that has been paid, with its payment intent. */
    const paidRegistration = async () => {
        const created = await createWithSession();
        const paymentIntent = `pi_test_${crypto.randomUUID()}`;
        await completed({ p_registration_id: created.registration_id, p_session_id: created.sessionId, p_payment_intent: paymentIntent });
        return { ...created, paymentIntent };
    };

    const deleteAll = async () => {
        await secret.from("registrations").delete().not("id", "is", null);
        await secret.from("stripe_events").delete().like("id", "evt_test_%");
    };

    let nonAdmin: DbClient;
    let cleanupNonAdmin: () => Promise<void> = async () => {};

    beforeAll(async () => {
        secret = secretClient();
        const user = await nonAdminClient();
        nonAdmin = user.client;
        cleanupNonAdmin = user.cleanup;
    });

    beforeEach(deleteAll);
    afterAll(async () => {
        await deleteAll();
        await cleanupNonAdmin();
    });

    describe("the double-submit guard", () => {
        it("returns the open registration for the same answers instead of making another", async () => {
            const key = uniqueDedupeKey();
            const first = await createPending({ p_dedupe_key: key });
            await secret.from("registrations").update({ stripe_checkout_session_id: "cs_test_dedupe" }).eq("id", first.registration_id);

            const again = await createPending({ p_dedupe_key: key });
            expect(again).toMatchObject({ registration_id: first.registration_id, is_existing: true, stripe_checkout_session_id: "cs_test_dedupe" });
            expect(first.is_existing).toBe(false);

            const { count } = await secret.from("registrations").select("id", { count: "exact", head: true });
            expect(count).toBe(1);
        });

        it("gives the same answers a new registration once the old session is nearly over, abandoned or in the other mode", async () => {
            const key = uniqueDedupeKey();
            const first = await createPending({ p_dedupe_key: key });

            expect((await createPending({ p_dedupe_key: key, p_livemode: true })).registration_id).not.toBe(first.registration_id);

            const nearlyOver = new Date(Date.now() + (CHECKOUT_REUSE_MIN_MINUTES - 1) * 60_000).toISOString();
            await secret.from("registrations").update({ checkout_expires_at: nearlyOver }).eq("id", first.registration_id);
            const second = await createPending({ p_dedupe_key: key });
            expect(second.registration_id).not.toBe(first.registration_id);

            await secret.rpc("abandon_unstarted_checkout", { p_registration_id: second.registration_id });
            expect((await createPending({ p_dedupe_key: key })).registration_id).not.toBe(second.registration_id);
        });

        it("records the mode on every registration", async () => {
            const test = await createPending();
            const live = await createPending({ p_livemode: true });
            expect((await registration(test.registration_id)).livemode).toBe(false);
            expect((await registration(live.registration_id)).livemode).toBe(true);
        });
    });

    describe("the transition table", () => {
        it("is exactly TRANSITIONS in status.ts", async () => {
            const { data, error } = await secret.from("registration_transitions").select("from_status, to_status, actor");
            expect(error).toBeNull();

            const expected = REGISTRATION_STATUSES.flatMap((from) =>
                REGISTRATION_STATUSES.flatMap((to) => (TRANSITIONS[from][to] ?? []).map((actor) => `${from}>${to}:${actor}`)),
            );
            const actual = (data ?? []).map((row) => `${row.from_status}>${row.to_status}:${row.actor}`);
            expect(actual.sort()).toEqual(expected.sort());
        });

        it("resolves every move the same way as resolveTransition", { timeout: 60_000 }, async () => {
            const checks = REGISTRATION_STATUSES.flatMap((current) =>
                REGISTRATION_STATUSES.flatMap((to) => AUDIT_ACTORS.map((actor) => ({ current, to, actor }))),
            );
            const results = await Promise.all(
                checks.map(({ current, to, actor }) =>
                    secret.rpc("resolve_registration_transition", { p_current: current, p_to: to, p_actor: actor }),
                ),
            );

            checks.forEach(({ current, to, actor }, index) => {
                expect(results[index].error).toBeNull();
                expect(results[index].data, `${current} -> ${to} by ${actor}`).toBe(resolveTransition(current, to, actor));
            });
        });

        it("is unreadable to anon, a logged-in non-admin and admins", async () => {
            const anon = await anonClient().from("registration_transitions").select("*");
            const signedIn = await nonAdmin.from("registration_transitions").select("*");
            const admin = await (await adminClient()).from("registration_transitions").select("*");
            expect(anon.error?.code).toBe(PERMISSION_DENIED);
            expect(signedIn.error?.code).toBe(PERMISSION_DENIED);
            expect(admin.error?.code).toBe(PERMISSION_DENIED);
        });
    });

    describe("abandon_unstarted_checkout", () => {
        it("abandons a pending registration with no session, with a system audit entry", async () => {
            const created = await createPending();
            const { data } = await secret.rpc("abandon_unstarted_checkout", { p_registration_id: created.registration_id });

            expect(data).toBe(true);
            expect((await registration(created.registration_id)).status).toBe("abandoned");
            expect(await auditActions(created.registration_id)).toContainEqual(
                expect.objectContaining({ action: "checkout_abandoned", actor: "system", from_status: "pending_payment", to_status: "abandoned" }),
            );
        });

        it("leaves a registration with a session alone (the expired webhook ends that one)", async () => {
            const created = await createWithSession();
            const { data } = await secret.rpc("abandon_unstarted_checkout", { p_registration_id: created.registration_id });
            expect(data).toBe(false);
            expect((await registration(created.registration_id)).status).toBe("pending_payment");
        });
    });

    describe("checkout.session.completed", () => {
        it("confirms a non-member with the payment facts and an audit entry tied to the event", async () => {
            const created = await createWithSession();
            const id = eventId();
            const result = await completed({ p_event_id: id, p_registration_id: created.registration_id, p_session_id: created.sessionId, p_payment_intent: "pi_test_confirmed" });

            expect(result).toEqual({ result: "processed", review_detail: null, entered_status: "confirmed" });
            expect(await registration(created.registration_id)).toMatchObject({
                status: "confirmed",
                stripe_payment_intent_id: "pi_test_confirmed",
                amount_paid_cents: 63500,
            });
            expect((await registration(created.registration_id)).paid_at).not.toBeNull();
            expect(await auditActions(created.registration_id)).toContainEqual({
                action: "payment_received",
                actor: "stripe_webhook",
                from_status: "pending_payment",
                to_status: "confirmed",
                stripe_event_id: id,
            });
            expect(await stripeEvent(id)).toMatchObject({ outcome: "processed", registration_id: created.registration_id, object_id: created.sessionId, attempts: 1 });
        });

        it("moves a member to awaiting verification", async () => {
            const created = await createWithSession(memberArgs());
            const result = await completed({ p_registration_id: created.registration_id, p_session_id: created.sessionId, p_amount_total: 48500 });
            expect(result.entered_status).toBe("awaiting_verification");
        });

        it("changes nothing when the same event is delivered again", async () => {
            const created = await createWithSession();
            const repeat = { p_event_id: eventId(), p_registration_id: created.registration_id, p_session_id: created.sessionId, p_payment_intent: "pi_test_twice" };

            await completed(repeat);
            const before = await registration(created.registration_id);
            const again = await completed(repeat);

            expect(again).toEqual({ result: "duplicate", review_detail: null, entered_status: null });
            expect(await registration(created.registration_id)).toEqual(before);
            expect((await auditActions(created.registration_id)).filter((entry) => entry.action === "payment_received")).toHaveLength(1);
        });

        it("accepts a session that was never saved on the registration, and saves it", async () => {
            const created = await createPending();
            const result = await completed({ p_registration_id: created.registration_id, p_session_id: "cs_test_unsaved" });
            expect(result.result).toBe("processed");
            expect((await registration(created.registration_id)).stripe_checkout_session_id).toBe("cs_test_unsaved");
        });

        it.each([
            ["a different amount", { p_amount_total: 100 }, "amount_mismatch"],
            ["another currency", { p_currency: "nzd" }, "currency_mismatch"],
            ["the other mode", { p_livemode: true }, "livemode_mismatch"],
            ["an unpaid session", { p_payment_status: "unpaid" }, "payment_not_paid"],
            ["no payment intent", { p_payment_intent: "" }, "payment_not_paid"],
            ["another session", { p_session_id: "cs_test_other" }, "session_mismatch"],
        ] as const)("flags %s for review and changes nothing", async (_label, overrides, detail) => {
            const created = await createWithSession();
            const id = eventId();
            const result = await completed({ p_event_id: id, p_registration_id: created.registration_id, p_session_id: created.sessionId, ...overrides });

            expect(result).toEqual({ result: "needs_review", review_detail: detail, entered_status: null });
            expect((await registration(created.registration_id)).status).toBe("pending_payment");
            expect(await stripeEvent(id)).toMatchObject({ outcome: "needs_review", detail, registration_id: created.registration_id });
        });

        it("flags an unknown registration", async () => {
            const result = await completed({ p_registration_id: crypto.randomUUID(), p_session_id: "cs_test_unknown" });
            expect(result).toMatchObject({ result: "needs_review", review_detail: "unknown_registration" });
        });

        it("flags a payment for a registration that was already abandoned", async () => {
            const created = await createWithSession();
            await expired({ p_registration_id: created.registration_id, p_session_id: created.sessionId });

            const result = await completed({ p_registration_id: created.registration_id, p_session_id: created.sessionId });
            expect(result).toMatchObject({ result: "needs_review", review_detail: "transition_not_allowed" });
            expect((await registration(created.registration_id)).status).toBe("abandoned");
        });

        it("treats a late payment event after a refund as already done, never moving backwards", async () => {
            const paid = await paidRegistration();
            await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 63500 });

            const late = await completed({ p_registration_id: paid.registration_id, p_session_id: paid.sessionId, p_payment_intent: paid.paymentIntent });
            expect(late).toEqual({ result: "processed", review_detail: null, entered_status: null });
            expect((await registration(paid.registration_id)).status).toBe("refunded");
        });

        it("rolls everything back when the update fails, so Stripe's retry can process it", async () => {
            const taken = await paidRegistration();
            const created = await createWithSession();
            const id = eventId();

            // The payment intent is unique, so reusing one makes the update fail inside the transaction
            const { error } = await secret.rpc("apply_checkout_completed", {
                p_event_id: id,
                p_event_created: new Date().toISOString(),
                p_livemode: false,
                p_registration_id: created.registration_id,
                p_session_id: created.sessionId,
                p_payment_intent: taken.paymentIntent,
                p_amount_total: 63500,
                p_currency: "aud",
                p_payment_status: "paid",
            });
            expect(error).not.toBeNull();
            expect(await stripeEvent(id)).toBeNull();
            expect((await registration(created.registration_id)).status).toBe("pending_payment");
        });

        it("processes an event again after an earlier attempt failed", async () => {
            const created = await createWithSession();
            const id = eventId();
            await secret.from("stripe_events").insert({
                id,
                type: "checkout.session.completed",
                stripe_created_at: new Date().toISOString(),
                livemode: false,
                outcome: "error",
            });

            const result = await completed({ p_event_id: id, p_registration_id: created.registration_id, p_session_id: created.sessionId });
            expect(result.result).toBe("processed");
            expect(await stripeEvent(id)).toMatchObject({ outcome: "processed", attempts: 2 });
        });
    });

    describe("checkout.session.expired", () => {
        it("abandons the registration and releases its workshop place", async () => {
            const created = await createWithSession(args({ p_ticket_option: "conference_workshop" }));
            const { data: before } = await secret.rpc("workshop_places_left");

            const result = await expired({ p_registration_id: created.registration_id, p_session_id: created.sessionId });
            expect(result).toEqual({ result: "processed", review_detail: null, entered_status: "abandoned" });
            expect((await registration(created.registration_id)).status).toBe("abandoned");

            const { data: after } = await secret.rpc("workshop_places_left");
            expect(after).toBe((before ?? 0) + 1);
            expect(await auditActions(created.registration_id)).toContainEqual(
                expect.objectContaining({ action: "checkout_abandoned", actor: "stripe_webhook" }),
            );
        });

        it("records an expiry for a registration abandoned at checkout as already done", async () => {
            const created = await createPending();
            await secret.rpc("abandon_unstarted_checkout", { p_registration_id: created.registration_id });

            const result = await expired({ p_registration_id: created.registration_id, p_session_id: "cs_test_expired_unsaved" });
            expect(result).toEqual({ result: "processed", review_detail: null, entered_status: null });
        });

        it("flags an expiry for a paid registration", async () => {
            const paid = await paidRegistration();
            const result = await expired({ p_registration_id: paid.registration_id, p_session_id: paid.sessionId });
            expect(result).toMatchObject({ result: "needs_review", review_detail: "transition_not_allowed" });
            expect((await registration(paid.registration_id)).status).toBe("confirmed");
        });
    });

    describe("charge.refunded", () => {
        it("marks a full refund as refunded, with the amount", async () => {
            const paid = await paidRegistration();
            const result = await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 63500 });

            expect(result).toEqual({ result: "processed", review_detail: null, entered_status: "refunded" });
            expect(await registration(paid.registration_id)).toMatchObject({ status: "refunded", refunded_amount_cents: 63500 });
            expect(await auditActions(paid.registration_id)).toContainEqual(
                expect.objectContaining({ action: "refund_recorded", from_status: "confirmed", to_status: "refunded" }),
            );
        });

        it("records a partial refund without changing the status, and flags it for GANZ", async () => {
            const paid = await paidRegistration();
            const result = await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 15000 });

            expect(result).toEqual({ result: "needs_review", review_detail: "partial_refund", entered_status: null });
            expect(await registration(paid.registration_id)).toMatchObject({ status: "confirmed", refunded_amount_cents: 15000 });
            expect(await auditActions(paid.registration_id)).toContainEqual(expect.objectContaining({ action: "partial_refund_recorded" }));
        });

        it("keeps the highest amount when refund events arrive out of order", async () => {
            const paid = await paidRegistration();
            await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 30000 });
            const older = await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 15000 });

            expect(older.result).toBe("processed");
            expect((await registration(paid.registration_id)).refunded_amount_cents).toBe(30000);
        });

        it("moves to refunded once the partial refunds add up to the full amount", async () => {
            const paid = await paidRegistration();
            await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 30000 });
            const full = await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 63500 });

            expect(full.entered_status).toBe("refunded");
            expect(await registration(paid.registration_id)).toMatchObject({ status: "refunded", refunded_amount_cents: 63500 });
        });

        it("refunds a member who is still waiting for the membership check", async () => {
            const created = await createWithSession(memberArgs());
            await completed({ p_registration_id: created.registration_id, p_session_id: created.sessionId, p_amount_total: 48500, p_payment_intent: "pi_test_member" });

            const result = await refunded({ p_payment_intent: "pi_test_member", p_amount_refunded: 48500 });
            expect(result.entered_status).toBe("refunded");
        });

        it("flags a refund larger than the payment", async () => {
            const paid = await paidRegistration();
            const result = await refunded({ p_payment_intent: paid.paymentIntent, p_amount_refunded: 63501 });
            expect(result).toMatchObject({ result: "needs_review", review_detail: "amount_mismatch" });
            expect((await registration(paid.registration_id)).status).toBe("confirmed");
        });

        it("flags a refund for a payment intent that isn't on any registration", async () => {
            const result = await refunded({ p_payment_intent: "pi_test_nobody", p_amount_refunded: 100 });
            expect(result).toMatchObject({ result: "needs_review", review_detail: "unknown_registration" });
        });

        it("changes nothing when the same refund event is delivered again", async () => {
            const paid = await paidRegistration();
            const repeat = { p_event_id: eventId(), p_payment_intent: paid.paymentIntent, p_amount_refunded: 63500 };
            await refunded(repeat);
            expect((await refunded(repeat)).result).toBe("duplicate");
            expect((await auditActions(paid.registration_id)).filter((entry) => entry.action === "refund_recorded")).toHaveLength(1);
        });
    });

    describe("grants", () => {
        it.each([
            ["anon", () => Promise.resolve(anonClient())],
            ["a logged-in non-admin", () => Promise.resolve(nonAdmin)],
            ["the admin", adminClient],
        ])("%s can't call the checkout or fulfilment functions", async (_label, client) => {
            const caller = await client();
            const calls = await Promise.all([
                caller.rpc("abandon_unstarted_checkout", { p_registration_id: crypto.randomUUID() }),
                caller.rpc("apply_checkout_completed", {
                    p_event_id: eventId(),
                    p_event_created: new Date().toISOString(),
                    p_livemode: false,
                    p_registration_id: crypto.randomUUID(),
                    p_session_id: "cs_test_x",
                    p_payment_intent: "pi_test_x",
                    p_amount_total: 1,
                    p_currency: "aud",
                    p_payment_status: "paid",
                }),
                caller.rpc("apply_checkout_expired", {
                    p_event_id: eventId(),
                    p_event_created: new Date().toISOString(),
                    p_livemode: false,
                    p_registration_id: crypto.randomUUID(),
                    p_session_id: "cs_test_x",
                }),
                caller.rpc("apply_charge_refunded", {
                    p_event_id: eventId(),
                    p_event_created: new Date().toISOString(),
                    p_livemode: false,
                    p_charge_id: "ch_test_x",
                    p_payment_intent: "pi_test_x",
                    p_amount_refunded: 1,
                    p_currency: "aud",
                }),
                caller.rpc("claim_stripe_event", {
                    p_event_id: eventId(),
                    p_type: "checkout.session.completed",
                    p_created: new Date().toISOString(),
                    p_livemode: false,
                    p_object_id: "cs_test_x",
                }),
                caller.rpc("resolve_registration_transition", { p_current: "pending_payment", p_to: "confirmed", p_actor: "admin" }),
            ]);
            for (const call of calls) expect(call.error?.code).toBe(PERMISSION_DENIED);
        });
    });
});
