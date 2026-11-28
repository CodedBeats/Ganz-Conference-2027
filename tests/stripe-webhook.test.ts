// @vitest-environment node
/**
 * The Stripe webhook (P2-16): the key guard, sorting events into ours and not ours, and the
 * endpoint itself - signature checks, recording each event once, and retrying a failed one.
 *
 * The database is an in-memory stand-in for `stripe_events`; payloads are signed with Stripe's own
 * test helper, so the real signature check runs.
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
    processed_at: string | null;
}

interface EventRow extends NewEventRow {
    attempts: number;
}

/** Just enough of the Supabase query builder for `stripe_events`. */
function fakeStripeEvents() {
    const rows = new Map<string, EventRow>();
    let failNextWrite = false;

    const matches = (row: EventRow, filters: [string, unknown][]) => {
        const columns = new Map<string, unknown>(Object.entries(row));
        return filters.every(([column, value]) => columns.get(column) === value);
    };

    const client = {
        from(table: string) {
            if (table !== "stripe_events") throw new Error(`unexpected table ${table}`);
            return {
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
        },
    };

    return { client, rows, failNextWrite: () => (failNextWrite = true) };
}

const mocks = vi.hoisted(() => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));

import { checkStripeKey, getStripe, getWebhookSecret, STRIPE_API_VERSION, stripeKeyMode } from "../src/lib/stripe/server";
import { classifyStripeEvent } from "../src/lib/registration/webhook";
import { POST } from "../src/app/api/stripe/webhook/route";

const WEBHOOK_SECRET = "whsec_test_secret_for_vitest";
const REGISTRATION_ID = "6f1c2a9e-3b7d-4c55-9a1e-2f4b8d6c0e11";
const OUR_METADATA = { source: "ganz-conference-2027", registration_id: REGISTRATION_ID };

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

const checkoutSession = (metadata: Record<string, string> | null) => ({ id: "cs_test_1", object: "checkout.session", metadata });
const charge = (paymentIntent: string | null) => ({ id: "ch_test_1", object: "charge", payment_intent: paymentIntent });

function signedRequest(event: object, { secret = WEBHOOK_SECRET, signature }: { secret?: string; signature?: string | null } = {}) {
    const payload = JSON.stringify(event);
    const header = signature === undefined ? Stripe.webhooks.generateTestHeaderString({ payload, secret }) : signature;
    return new Request("http://localhost:3000/api/stripe/webhook", {
        method: "POST",
        body: payload,
        headers: header === null ? {} : { "stripe-signature": header },
    });
}

let db: ReturnType<typeof fakeStripeEvents>;

beforeEach(() => {
    db = fakeStripeEvents();
    mocks.createAdminClient.mockReturnValue(db.client);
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

    it("refuses a test key in Vercel Production", () => {
        expect(checkStripeKey({ STRIPE_SECRET_KEY: "rk_test_abc", VERCEL_ENV: "production" })).toMatchObject({ ok: false });
    });

    it("never puts the key in the problem it reports", () => {
        const check = checkStripeKey({ STRIPE_SECRET_KEY: "rk_live_supersecretvalue" });
        expect(check.ok).toBe(false);
        expect(JSON.stringify(check)).not.toContain("supersecretvalue");
    });

    it("gives no client when the key is missing or not allowed here", () => {
        expect(getStripe({})).toBeNull();
        expect(getStripe({ STRIPE_SECRET_KEY: "rk_live_abc" })).toBeNull();
        expect(getStripe({ STRIPE_SECRET_KEY: "rk_test_abc" })).toBeInstanceOf(Stripe);
    });

    it("only accepts a webhook signing secret", () => {
        expect(getWebhookSecret({ STRIPE_WEBHOOK_SECRET: "whsec_abc" })).toBe("whsec_abc");
        expect(getWebhookSecret({ STRIPE_WEBHOOK_SECRET: "rk_test_abc" })).toBeNull();
        expect(getWebhookSecret({})).toBeNull();
    });
});

describe("classifyStripeEvent", () => {
    it("picks out our Checkout Sessions by their metadata", () => {
        for (const type of ["checkout.session.completed", "checkout.session.expired"]) {
            expect(classifyStripeEvent(asEvent(stripeEvent(type, checkoutSession(OUR_METADATA))))).toEqual({
                kind: "checkout_session",
                type,
                registrationId: REGISTRATION_ID,
                sessionId: "cs_test_1",
            });
        }
    });

    it("ignores Checkout Sessions from other integrations, or with a broken registration id", () => {
        const others: (Record<string, string> | null)[] = [null, {}, { source: "woocommerce" }, { ...OUR_METADATA, registration_id: "not-a-uuid" }];
        for (const metadata of others) {
            expect(classifyStripeEvent(asEvent(stripeEvent("checkout.session.completed", checkoutSession(metadata))))).toEqual({
                kind: "ignored",
                reason: "not_ours",
            });
        }
    });

    it("passes refunds on to be matched by payment intent", () => {
        expect(classifyStripeEvent(asEvent(stripeEvent("charge.refunded", charge("pi_test_1"))))).toEqual({
            kind: "charge_refunded",
            chargeId: "ch_test_1",
            paymentIntentId: "pi_test_1",
        });
        expect(
            classifyStripeEvent(asEvent(stripeEvent("charge.refunded", { ...charge(null), payment_intent: { id: "pi_test_2" } }))),
        ).toMatchObject({ paymentIntentId: "pi_test_2" });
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

describe("POST /api/stripe/webhook", () => {
    it("refuses a request without a signature and touches nothing", async () => {
        const response = await POST(signedRequest(stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA)), { signature: null }));
        expect(response.status).toBe(400);
        expect(db.rows.size).toBe(0);
    });

    it("refuses a request signed with another secret", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        const response = await POST(signedRequest(event, { secret: "whsec_someone_else" }));
        expect(response.status).toBe(400);
        expect(db.rows.size).toBe(0);
    });

    it("refuses a body that was changed after signing", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        const header = Stripe.webhooks.generateTestHeaderString({ payload: JSON.stringify(event), secret: WEBHOOK_SECRET });
        const tampered = { ...event, livemode: true };
        const response = await POST(signedRequest(tampered, { signature: header }));
        expect(response.status).toBe(400);
        expect(db.rows.size).toBe(0);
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
    });

    it("records an unsubscribed event type as ignored", async () => {
        const event = stripeEvent("payment_intent.succeeded", { id: "pi_test_1" });
        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "ignored" });
    });

    it("records our Checkout Session with its id (handled in P2-17)", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rows.get(event.id)).toMatchObject({ object_id: "cs_test_1" });
    });

    it("records a refund with its charge id (handled in P2-17)", async () => {
        const event = stripeEvent("charge.refunded", charge("pi_test_1"));
        expect((await POST(signedRequest(event))).status).toBe(200);
        expect(db.rows.get(event.id)).toMatchObject({ object_id: "ch_test_1" });
    });

    it("answers a repeated delivery with 200 and records it only once", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        await POST(signedRequest(event));
        const first = { ...db.rows.get(event.id) };

        const response = await POST(signedRequest(event));
        expect(response.status).toBe(200);
        expect(db.rows.size).toBe(1);
        expect(db.rows.get(event.id)).toEqual(first);
    });

    it("answers 500 and records the failure when processing fails, then processes the retry", async () => {
        const event = stripeEvent("checkout.session.completed", checkoutSession(OUR_METADATA));
        db.failNextWrite();

        const failed = await POST(signedRequest(event));
        expect(failed.status).toBe(500);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "error", attempts: 1, processed_at: null });

        const retried = await POST(signedRequest(event));
        expect(retried.status).toBe(200);
        expect(db.rows.get(event.id)).toMatchObject({ outcome: "ignored", attempts: 2, object_id: "cs_test_1" });
    });

    it("never logs the payload", async () => {
        const event = stripeEvent("checkout.session.completed", { ...checkoutSession(OUR_METADATA), customer_email: "person@example.com" });
        await POST(signedRequest(event));

        const logged = [console.log, console.warn, console.error].flatMap((log) => vi.mocked(log).mock.calls).flat().join(" ");
        expect(logged).toContain(event.id);
        expect(logged).not.toContain("person@example.com");
    });
});
