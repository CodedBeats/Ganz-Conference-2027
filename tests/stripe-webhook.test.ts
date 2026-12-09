// @vitest-environment node
/**
 * The Stripe webhook (P2-16, P2-17): the key guard, sorting events into ours and not ours, and the
 * endpoint itself - signature checks, recording each event once, retrying a failed one, and
 * handing our events to the right fulfilment function.
 *
 * The database is an in-memory stand-in for `stripe_events` and the payment intent lookup; the
 * fulfilment functions themselves are covered against the real database in
 * `tests/db/stripe-fulfilment.db.test.ts`. Payloads are signed with Stripe's own test helper, so the
 * real signature check runs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

vi.mock("server-only", () => ({}));

interface NewEventRow {
    id: string;
    type: string;
    outcome: string;
    livemode: boolean;
    object_id: string | null;
    detail: string | null;
    processed_at: string | null;
}

interface EventRow extends NewEventRow {
    attempts: number;
}

type RpcResponse = { data: { result: string; review_detail: string | null; entered_status: string | null }[] | null; error: { code: string; message: string } | null };

/** Just enough of the Supabase client for `stripe_events`, the payment intent lookup and `rpc`. */
function fakeDatabase() {
    const rows = new Map<string, EventRow>();
    /** payment intent id → registration id */
    const paidRegistrations = new Map<string, string>();
    /** payment intent id → registration id, for paid difference links (P2-23b) */
    const paidDifferences = new Map<string, string>();
    let failNextWrite = false;

    const matches = (row: EventRow, filters: [string, unknown][]) => {
        const columns = new Map<string, unknown>(Object.entries(row));
        return filters.every(([column, value]) => columns.get(column) === value);
    };

    const registrations = {
        select: () => ({
            eq: (_column: string, paymentIntentId: string) => ({
                maybeSingle: async () => {
                    const id = paidRegistrations.get(paymentIntentId);
                    return { data: id ? { id } : null, error: null };
                },
            }),
        }),
    };

    const differencePayments = {
        select: () => ({
            eq: (_column: string, paymentIntentId: string) => ({
                maybeSingle: async () => {
                    const registrationId = paidDifferences.get(paymentIntentId);
                    return { data: registrationId ? { registration_id: registrationId } : null, error: null };
                },
            }),
        }),
    };

    const stripeEvents = {
        upsert(row: NewEventRow) {
            return {
                select: async () => {
                    if (failNextWrite) {
                        failNextWrite = false;
                        return { data: null, error: { code: "08006", message: "connection failure" } };
                    }
                    if (rows.has(row.id)) return { data: [], error: null };
                    rows.set(row.id, { attempts: 1, ...row });
                    return { data: [{ id: row.id }], error: null };
                },
            };
        },
        select() {
            const filters: [string, unknown][] = [];
            const found = () => [...rows.values()].find((row) => matches(row, filters)) ?? null;
            const query = {
                eq(column: string, value: unknown) {
                    filters.push([column, value]);
                    return query;
                },
                single: async () => {
                    const row = found();
                    return row ? { data: row, error: null } : { data: null, error: { code: "PGRST116", message: "no rows" } };
                },
                maybeSingle: async () => ({ data: found(), error: null }),
            };
            return query;
        },
        update(patch: Partial<EventRow>) {
            const filters: [string, unknown][] = [];
            const query = {
                eq(column: string, value: unknown) {
                    filters.push([column, value]);
                    return query;
                },
                then(resolve: (result: { error: null }) => void) {
                    for (const row of rows.values()) if (matches(row, filters)) Object.assign(row, patch);
                    resolve({ error: null });
                },
            };
            return query;
        },
        insert: async (row: NewEventRow) => {
            if (rows.has(row.id)) return { error: { code: "23505", message: "duplicate key" } };
            rows.set(row.id, { attempts: 1, ...row });
            return { error: null };
        },
    };

    const rpc = vi.fn<(name: string, args: Record<string, unknown>) => Promise<RpcResponse>>();

    const client = {
        from(table: string) {
            if (table === "stripe_events") return stripeEvents;
            if (table === "registrations") return registrations;
            if (table === "membership_difference_payments") return differencePayments;
            throw new Error(`unexpected table ${table}`);
        },
        rpc,
    };

    return { client, rows, rpc, paidRegistrations, paidDifferences, failNextWrite: () => (failNextWrite = true) };
}

const mocks = vi.hoisted(() => ({
    createAdminClient: vi.fn(),
    getStripe: vi.fn(),
    retrievePaymentIntent: vi.fn(),
    after: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
// The emails are sent after the response; here they're only checked as asked for (emailDelivery has its own tests)
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: mocks.after }));
vi.mock("@/lib/stripe/server", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../src/lib/stripe/server")>()),
    getStripe: mocks.getStripe,
}));

import { classifyStripeEvent } from "../src/lib/registration/webhook";
import { POST } from "../src/app/api/stripe/webhook/route";

const stripeServer = await vi.importActual<typeof import("../src/lib/stripe/server")>("../src/lib/stripe/server");
const { checkStripeKey, getStripe, getWebhookSecret, STRIPE_API_VERSION, stripeKeyMode } = stripeServer;

const WEBHOOK_SECRET = "whsec_test_secret_for_vitest";
const REGISTRATION_ID = "6f1c2a9e-3b7d-4c55-9a1e-2f4b8d6c0e11";
const OUR_METADATA = { source: "ganz-conference-2027", registration_id: REGISTRATION_ID };
const DIFFERENCE_METADATA = { ...OUR_METADATA, purpose: "membership_difference" };

let eventCounter = 0;

/** A minimal event of the given type; Stripe would send many more fields. */
function stripeEvent(type: string, object: Record<string, unknown>, id = `evt_test_${++eventCounter}`) {
    return {
        id,
        object: "event",
        type,
        created: 1_795_000_000,
        livemode: false,
        api_version: STRIPE_API_VERSION,
        data: { object },
    };
}

/** For the pure classifier, which only reads the fields above. */
const asEvent = (event: ReturnType<typeof stripeEvent>) => event as unknown as Stripe.Event;

const checkoutSession = (metadata: Record<string, string> | null, fields: Record<string, unknown> = {}) => ({
    id: "cs_test_1",
    object: "checkout.session",
    metadata,
    payment_intent: "pi_test_1",
    amount_total: 63500,
    currency: "aud",
    payment_status: "paid",
    ...fields,
});
const charge = (paymentIntent: unknown, amountRefunded = 63500) => ({
    id: "ch_test_1",
    object: "charge",
    payment_intent: paymentIntent,
    amount_refunded: amountRefunded,
    currency: "aud",
});

function signedRequest(event: object, { secret = WEBHOOK_SECRET, signature }: { secret?: string; signature?: string | null } = {}) {
    const payload = JSON.stringify(event);
    const header = signature === undefined ? Stripe.webhooks.generateTestHeaderString({ payload, secret }) : signature;
    return new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        body: payload,
        headers: header === null ? {} : { "stripe-signature": header },
    });
}

const fulfilled = (result: string, reviewDetail: string | null = null, enteredStatus: string | null = null): RpcResponse => ({
    data: [{ result, review_detail: reviewDetail, entered_status: enteredStatus }],
    error: null,
});

const allLogs = () => [console.log, console.warn, console.error].flatMap((log) => vi.mocked(log).mock.calls).flat().join(" ");

let db: ReturnType<typeof fakeDatabase>;

beforeEach(() => {
    db = fakeDatabase();
    mocks.createAdminClient.mockReturnValue(db.client);
    mocks.getStripe.mockReturnValue({ stripe: { paymentIntents: { retrieve: mocks.retrievePaymentIntent } }, mode: "test" });
    mocks.after.mockReset();
    vi.stubEnv("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("the Stripe key guard", () => {
    it("reads the mode off secret and restricted keys only", () => {
        expect(stripeKeyMode("sk_test_abc")).toBe("test");
        expect(stripeKeyMode("rk_test_abc")).toBe("test");
        expect(stripeKeyMode("rk_live_abc")).toBe("live");
        expect(stripeKeyMode("pk_test_abc")).toBeNull();
        expect(stripeKeyMode("whsec_abc")).toBeNull();
    });

    it("allows a test key locally and in previews", () => {
        expect(checkStripeKey({ STRIPE_SECRET_KEY: "rk_test_abc" })).toMatchObject({ ok: true, mode: "test" });
        expect(checkStripeKey({ STRIPE_SECRET_KEY: "rk_test_abc", VERCEL_ENV: "preview" })).toMatchObject({ ok: true });
    });

    it("refuses a live key anywhere but Vercel Production", () => {
        expect(checkStripeKey({ STRIPE_SECRET_KEY: "rk_live_abc" })).toMatchObject({ ok: false });
        expect(checkStripeKey({ STRIPE_SECRET_KEY: "sk_live_abc", VERCEL_ENV: "preview" })).toMatchObject({ ok: false });
        expect(checkStripeKey({ STRIPE_SECRET_KEY: "rk_live_abc", VERCEL_ENV: "production" })).toMatchObject({
            ok: true,
            mode: "live",
        });
    });

    it("refuses a test key in Vercel Production now registration is open", () => {
        const production = { STRIPE_SECRET_KEY: "rk_test_abc", VERCEL_ENV: "production" };
        expect(stripeServer.ALLOW_TEST_PAYMENTS_IN_PRODUCTION).toBe(false);
        expect(checkStripeKey(production)).toMatchObject({ ok: false, problem: expect.stringContaining("test key") });
        expect(getStripe(production)).toBeNull();
    });

    it("only allows a test key in Vercel Production with the preview switch on", () => {
        const production = { STRIPE_SECRET_KEY: "rk_test_abc", VERCEL_ENV: "production" };
        expect(checkStripeKey(production, true)).toMatchObject({ ok: true, mode: "test" });
        expect(checkStripeKey(production, false)).toMatchObject({ ok: false });
        // the live key guard doesn't depend on the switch
        expect(checkStripeKey({ STRIPE_SECRET_KEY: "rk_live_abc" }, true)).toMatchObject({ ok: false });
    });

    it("never puts the key in the problem it reports", () => {
        const check = checkStripeKey({ STRIPE_SECRET_KEY: "rk_live_supersecretvalue" });
        expect(check.ok).toBe(false);
        expect(JSON.stringify(check)).not.toContain("supersecretvalue");
    });

    it("gives no client when the key is missing or not allowed here", () => {
        expect(getStripe({})).toBeNull();
        expect(getStripe({ STRIPE_SECRET_KEY: "rk_live_abc" })).toBeNull();
        const connection = getStripe({ STRIPE_SECRET_KEY: "rk_test_abc" });
        expect(connection?.stripe).toBeInstanceOf(Stripe);
        expect(connection?.mode).toBe("test");
    });

    it("only accepts a webhook signing secret", () => {
        expect(getWebhookSecret({ STRIPE_WEBHOOK_SECRET: "whsec_abc" })).toBe("whsec_abc");
        expect(getWebhookSecret({ STRIPE_WEBHOOK_SECRET: "rk_test_abc" })).toBeNull();
        expect(getWebhookSecret({})).toBeNull();
    });
});

describe("classifyStripeEvent", () => {
    it("picks out our completed Checkout Sessions with their payment facts", () => {
        expect(classifyStripeEvent(asEvent(stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA))))).toEqual({
            kind: "checkout_completed",
            registrationId: REGISTRATION_ID,
            sessionId: "cs_test_1",
            payment: { paymentIntentId: "pi_test_1", amountTotal: 63500, currency: "aud", paymentStatus: "paid" },
        });
    });

    it("reads an expanded payment intent too", () => {
        const session = checkoutSession(OUR_METADATA, { payment_intent: { id: "pi_test_2" } });
        expect(classifyStripeEvent(asEvent(stripeEvent("checkout.session.completed", session)))).toMatchObject({
            payment: { paymentIntentId: "pi_test_2" },
        });
    });

    it("picks out our expired Checkout Sessions", () => {
        expect(classifyStripeEvent(asEvent(stripeEvent("checkout.session.expired", checkoutSession(OUR_METADATA))))).toEqual({
            kind: "checkout_expired",
            registrationId: REGISTRATION_ID,
            sessionId: "cs_test_1",
        });
    });

    it("picks out our difference links, completed or expired (P2-23b)", () => {
        const session = checkoutSession(DIFFERENCE_METADATA, { amount_total: 15000 });
        expect(classifyStripeEvent(asEvent(stripeEvent("checkout.session.completed", session)))).toEqual({
            kind: "difference_completed",
            registrationId: REGISTRATION_ID,
            sessionId: "cs_test_1",
            payment: { paymentIntentId: "pi_test_1", amountTotal: 15000, currency: "aud", paymentStatus: "paid" },
        });
        expect(classifyStripeEvent(asEvent(stripeEvent("checkout.session.expired", session)))).toEqual({
            kind: "difference_expired",
            registrationId: REGISTRATION_ID,
            sessionId: "cs_test_1",
        });
    });

    it("ignores one of our sessions with a purpose it doesn't know", () => {
        const session = checkoutSession({ ...OUR_METADATA, purpose: "something_new" });
        expect(classifyStripeEvent(asEvent(stripeEvent("checkout.session.completed", session)))).toEqual({ kind: "ignored", reason: "not_ours" });
    });

    it("ignores Checkout Sessions from other integrations, or with a broken registration id", () => {
        const others: (Record<string, string> | null)[] = [null, {}, { source: "woocommerce" }, { ...OUR_METADATA, registration_id: "not-a-uuid" }];
        for (const type of ["checkout.session.completed", "checkout.session.expired"]) {
            for (const metadata of others) {
                expect(classifyStripeEvent(asEvent(stripeEvent(type, checkoutSession(metadata))))).toEqual({
                    kind: "ignored",
                    reason: "not_ours",
                });
            }
        }
    });

    it("passes refunds on to be matched by payment intent, with the running total", () => {
        expect(classifyStripeEvent(asEvent(stripeEvent("charge.refunded", charge("pi_test_1", 20000))))).toEqual({
            kind: "charge_refunded",
            chargeId: "ch_test_1",
            paymentIntentId: "pi_test_1",
            amountRefunded: 20000,
            currency: "aud",
        });
        expect(classifyStripeEvent(asEvent(stripeEvent("charge.refunded", charge({ id: "pi_test_2" }))))).toMatchObject({
            paymentIntentId: "pi_test_2",
        });
    });

    it("ignores a refunded charge with no payment intent", () => {
        expect(classifyStripeEvent(asEvent(stripeEvent("charge.refunded", charge(null))))).toEqual({ kind: "ignored", reason: "not_ours" });
    });

    it("ignores event types we don't subscribe to", () => {
        expect(classifyStripeEvent(asEvent(stripeEvent("payment_intent.succeeded", { id: "pi_test_1" })))).toEqual({
            kind: "ignored",
            reason: "unhandled_type",
        });
    });
});

describe("POST /api/stripe/webhook: signatures and recording", () => {
    it("refuses a request without a signature and touches nothing", async () => {
        const response = await POST(signedRequest(stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA)), { signature: null }));
        expect(response.status).toBe(400);
        expect(db.rows.size).toBe(0);
        expect(db.rpc).not.toHaveBeenCalled();
    });

    it("refuses a request signed with another secret", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        const response = await POST(signedRequest(event, { secret: "whsec_someone_else" }));
        expect(response.status).toBe(400);
        expect(db.rows.size).toBe(0);
        expect(db.rpc).not.toHaveBeenCalled();
    });

    it("refuses a body that was changed after signing", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        const header = Stripe.webhooks.generateTestHeaderString({ payload: JSON.stringify(event), secret: WEBHOOK_SECRET });
        const tampered = { ...event, data: { object: checkoutSession(OUR_METADATA, { amount_total: 1 }) } };
        const response = await POST(signedRequest(tampered, { signature: header }));
        expect(response.status).toBe(400);
        expect(db.rpc).not.toHaveBeenCalled();
    });

    it("answers 500 when the deployment isn't configured, so Stripe retries later", async () => {
        vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");
        const response = await POST(signedRequest(stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA))));
        expect(response.status).toBe(500);
        expect(db.rows.size).toBe(0);
    });

    it("records an unrelated event as ignored, with no payload", async () => {
        const event = stripeEvent("checkout.session.completed", { ...checkoutSession({ source: "woocommerce" }), customer_email: "shop@example.com" });
        const response = await POST(signedRequest(event));

        expect(response.status).toBe(200);
        const row = db.rows.get(event.id);
        expect(row).toMatchObject({ type: "checkout.session.completed", outcome: "ignored", object_id: null, livemode: false });
        expect(JSON.stringify(row)).not.toContain("shop@example.com");
        expect(db.rpc).not.toHaveBeenCalled();
    });

    it("records an unsubscribed event type as ignored", async () => {
        const event = stripeEvent("payment_intent.succeeded", { id: "pi_test_1" });
        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "ignored" });
    });

    it("answers a repeated unrelated delivery with 200 and records it only once", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(null));
        await POST(signedRequest(event));
        const first = { ...db.rows.get(event.id) };

        const response = await POST(signedRequest(event));
        expect(response.status).toBe(200);
        expect(db.rows.size).toBe(1);
        expect(db.rows.get(event.id)).toEqual(first);
    });

    it("answers 500 and records the failure when recording fails, then processes the retry", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(null));
        db.failNextWrite();

        const failed = await POST(signedRequest(event));
        expect(failed.status).toBe(500);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "error", attempts: 1, processed_at: null });

        const retried = await POST(signedRequest(event));
        expect(retried.status).toBe(200);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "ignored", attempts: 2 });
    });

    it("never logs the payload", async () => {
        db.rpc.mockResolvedValue(fulfilled("processed", null, "confirmed"));
        const event = stripeEvent("checkout.session.completed", { ...checkoutSession(OUR_METADATA), customer_email: "person@example.com" });
        await POST(signedRequest(event));

        expect(allLogs()).toContain(event.id);
        expect(allLogs()).not.toContain("person@example.com");
    });
});

describe("POST /api/stripe/webhook: our payments", () => {
    it("applies a completed payment with the session's payment facts", async () => {
        db.rpc.mockResolvedValue(fulfilled("processed", null, "confirmed"));
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_checkout_completed", {
            p_event_id: event.id,
            p_event_created: new Date(event.created * 1000).toISOString(),
            p_livemode: false,
            p_registration_id: REGISTRATION_ID,
            p_session_id: "cs_test_1",
            p_payment_intent: "pi_test_1",
            p_amount_total: 63500,
            p_currency: "aud",
            p_payment_status: "paid",
        });
        // the emails for the new status are sent after the response
        expect(allLogs()).toMatch(/now confirmed; sending .*non_member_confirmation/);
        expect(mocks.after).toHaveBeenCalledTimes(1);
    });

    it("sends a member's payment to the membership check, with their emails", async () => {
        db.rpc.mockResolvedValue(fulfilled("processed", null, "awaiting_verification"));
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA, { amount_total: 48500 }));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_checkout_completed", expect.objectContaining({ p_amount_total: 48500 }));
        expect(allLogs()).toContain(
            `${REGISTRATION_ID} is now awaiting_verification; sending member_payment_received, payment_receipt, admin_new_registration_alert`,
        );
        expect(allLogs()).not.toContain("non_member_confirmation");
        expect(mocks.after).toHaveBeenCalledTimes(1);
    });

    it("answers 200 for a payment that needs review, and says why in the log", async () => {
        db.rpc.mockResolvedValue(fulfilled("needs_review", "amount_mismatch"));
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA, { amount_total: 100 }));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain("needs_review (amount_mismatch)");
        expect(allLogs()).not.toMatch(/sending/);
    });

    it("answers 200 for a repeated payment event without sending anything again", async () => {
        db.rpc.mockResolvedValue(fulfilled("duplicate"));
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(allLogs()).toContain("duplicate");
        expect(allLogs()).not.toMatch(/sending/);
        expect(mocks.after).not.toHaveBeenCalled();
    });

    it("sends a missing payment intent or amount through as values that can't match", async () => {
        db.rpc.mockResolvedValue(fulfilled("needs_review", "payment_not_paid"));
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA, { payment_intent: null, amount_total: null, currency: null }));
        await POST(signedRequest(event));
        expect(db.rpc).toHaveBeenCalledWith(
            "apply_checkout_completed",
            expect.objectContaining({ p_payment_intent: "", p_amount_total: 0, p_currency: "" }),
        );
    });

    it("answers 500 and records the failure when the database function fails", async () => {
        db.rpc.mockResolvedValue({ data: null, error: { code: "40001", message: "could not serialize access" } });
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));

        expect((await POST(signedRequest(event))).status).toBe(500);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "error", attempts: 1 });
    });

    it("answers 500 for an answer it doesn't recognise, rather than guessing", async () => {
        db.rpc.mockResolvedValue(fulfilled("something_new"));
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        expect((await POST(signedRequest(event))).status).toBe(500);
    });

    it("applies an expired checkout", async () => {
        db.rpc.mockResolvedValue(fulfilled("processed", null, "abandoned"));
        const event = stripeEvent("checkout.session.expired", checkoutSession(OUR_METADATA, { payment_status: "unpaid" }));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_checkout_expired", {
            p_event_id: event.id,
            p_event_created: new Date(event.created * 1000).toISOString(),
            p_livemode: false,
            p_registration_id: REGISTRATION_ID,
            p_session_id: "cs_test_1",
        });
    });
});

describe("POST /api/stripe/webhook: difference links (P2-23b)", () => {
    it("applies a paid difference, without the new-registration alert, and receipts only the difference", async () => {
        db.rpc.mockResolvedValue(fulfilled("processed", null, "confirmed"));
        const event = stripeEvent("checkout.session.completed", checkoutSession(DIFFERENCE_METADATA, { amount_total: 15000 }));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_difference_completed", {
            p_event_id: event.id,
            p_event_created: new Date(event.created * 1000).toISOString(),
            p_livemode: false,
            p_registration_id: REGISTRATION_ID,
            p_session_id: "cs_test_1",
            p_payment_intent: "pi_test_1",
            p_amount_total: 15000,
            p_currency: "aud",
            p_payment_status: "paid",
        });
        // only the confirmation: no receipt for the whole amount, no alert
        expect(allLogs()).toMatch(/now confirmed; sending non_member_confirmation(?!,)/);
        expect(allLogs()).not.toContain("admin_new_registration_alert");
        // the original payment already had its receipt; this one is for the difference
        expect(allLogs()).toContain("sending payment_receipt for the paid difference");
        expect(mocks.after).toHaveBeenCalledTimes(2);
    });

    it("applies an expired difference link, which sends nothing", async () => {
        db.rpc.mockResolvedValue(fulfilled("processed"));
        const event = stripeEvent("checkout.session.expired", checkoutSession(DIFFERENCE_METADATA, { payment_status: "unpaid" }));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_difference_expired", {
            p_event_id: event.id,
            p_event_created: new Date(event.created * 1000).toISOString(),
            p_livemode: false,
            p_registration_id: REGISTRATION_ID,
            p_session_id: "cs_test_1",
        });
        expect(allLogs()).not.toMatch(/sending/);
    });

    it("matches a refund of a paid difference to its registration", async () => {
        db.paidDifferences.set("pi_difference", REGISTRATION_ID);
        db.rpc.mockResolvedValue(fulfilled("needs_review", "partial_refund"));
        const event = stripeEvent("charge.refunded", charge("pi_difference", 15000));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_charge_refunded", expect.objectContaining({ p_payment_intent: "pi_difference", p_amount_refunded: 15000 }));
        expect(mocks.retrievePaymentIntent).not.toHaveBeenCalled();
    });
});

describe("POST /api/stripe/webhook: refunds", () => {
    it("applies a refund for one of our payments", async () => {
        db.paidRegistrations.set("pi_test_1", REGISTRATION_ID);
        db.rpc.mockResolvedValue(fulfilled("processed", null, "refunded"));
        const event = stripeEvent("charge.refunded", charge("pi_test_1", 63500));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_charge_refunded", {
            p_event_id: event.id,
            p_event_created: new Date(event.created * 1000).toISOString(),
            p_livemode: false,
            p_charge_id: "ch_test_1",
            p_payment_intent: "pi_test_1",
            p_amount_refunded: 63500,
            p_currency: "aud",
        });
        expect(allLogs()).toMatch(/now refunded; sending .*refund_processed/);
        expect(mocks.retrievePaymentIntent).not.toHaveBeenCalled();
    });

    it("ignores a refund from the shop, after checking its payment intent", async () => {
        mocks.retrievePaymentIntent.mockResolvedValue({ id: "pi_shop", metadata: { order_id: "123" } });
        const event = stripeEvent("charge.refunded", charge("pi_shop"));

        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(mocks.retrievePaymentIntent).toHaveBeenCalledWith("pi_shop");
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "ignored", object_id: null });
        expect(db.rpc).not.toHaveBeenCalled();
    });

    it("asks Stripe to retry a refund that arrives before its payment was recorded", async () => {
        mocks.retrievePaymentIntent.mockResolvedValue({ id: "pi_test_1", metadata: OUR_METADATA });
        const event = stripeEvent("charge.refunded", charge("pi_test_1"));

        expect((await POST(signedRequest(event))).status).toBe(500);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "error", detail: "refund_before_payment" });

        // once the payment is recorded, the retry applies it
        db.paidRegistrations.set("pi_test_1", REGISTRATION_ID);
        db.rpc.mockResolvedValue(fulfilled("processed", null, "refunded"));
        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rpc).toHaveBeenCalledWith("apply_charge_refunded", expect.objectContaining({ p_event_id: event.id }));
    });

    it("answers 500 when it can't check an unmatched refund", async () => {
        mocks.getStripe.mockReturnValue(null);
        const event = stripeEvent("charge.refunded", charge("pi_unknown"));
        expect((await POST(signedRequest(event))).status).toBe(500);
    });
});
