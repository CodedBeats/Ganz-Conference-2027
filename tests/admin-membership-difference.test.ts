// @vitest-environment node
/**
 * Paying the difference (P2-23b): the Stripe parameters and display helpers, the admin action that
 * makes a link, and closing an open link before an approve or reject.
 *
 * The database functions themselves are covered in `tests/db/membership-difference.db.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    getCurrentUser: vi.fn(),
    rpc: vi.fn(),
    registrationRow: vi.fn(),
    revalidatePath: vi.fn(),
    getStripe: vi.fn(),
    createSession: vi.fn(),
    expireSession: vi.fn(),
    retrieveSession: vi.fn(),
}));

vi.mock("server-only", () => ({}));
// Emails are sent after the response; here they're only checked as asked for (emailDelivery has its own tests)
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({
    createClient: async () => ({
        rpc: mocks.rpc,
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.registrationRow }) }) }),
    }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth")>()),
    getCurrentUser: mocks.getCurrentUser,
}));
vi.mock("@/lib/stripe/server", () => ({ getStripe: mocks.getStripe }));

import { requestMembershipDifference } from "../src/lib/registration/adminActions";
import { DIFFERENCE_LINK_MINUTES, MEMBERSHIP_CHECK_FAILED_NOTE, MEMBERSHIP_FOLLOWUP_HOURS } from "../src/lib/registration/config";
import {
    buildDifferenceCheckoutParams,
    differenceIdempotencyKey,
    differenceLinkExpiry,
    differenceReturnUrl,
    openDifferenceLink,
    toDifferenceLink,
    type DifferenceLinkRow,
} from "../src/lib/registration/difference";
import { closeOpenDifferenceLink } from "../src/lib/registration/difference.server";
import { toCents } from "../src/lib/registration/money";
import { buildDifferenceCheckoutMetadata, parseCheckoutPurpose } from "../src/lib/registration/stripe";

const ID = "6f1c2a8e-4b3d-4e7f-9a2b-1c3d4e5f6a7b";
const REF = "a".repeat(32);
const NOW = new Date("2027-01-10T00:00:00Z");

beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.getCurrentUser.mockResolvedValue({ id: "admin-1", email: "admin@example.com", app_metadata: { role: "admin" } } satisfies Partial<User>);
    mocks.getStripe.mockReturnValue({
        stripe: { checkout: { sessions: { create: mocks.createSession, expire: mocks.expireSession, retrieve: mocks.retrieveSession } } },
        mode: "test",
    });
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("difference metadata", () => {
    it("marks difference links, and reads a missing purpose as a registration payment", () => {
        expect(buildDifferenceCheckoutMetadata(ID)).toEqual({ source: "ganz-conference-2027", registration_id: ID, purpose: "membership_difference" });
        expect(parseCheckoutPurpose({ source: "ganz-conference-2027", registration_id: ID })).toBe("registration");
        expect(parseCheckoutPurpose(buildDifferenceCheckoutMetadata(ID))).toBe("membership_difference");
        expect(parseCheckoutPurpose({ purpose: "refund" })).toBeNull();
    });
});

describe("difference links", () => {
    it("expire just under Stripe's 24-hour limit, matching the follow-up window", () => {
        expect(MEMBERSHIP_FOLLOWUP_HOURS).toBe(24);
        expect(DIFFERENCE_LINK_MINUTES).toBeLessThan(24 * 60);
        expect(DIFFERENCE_LINK_MINUTES).toBeGreaterThan(23 * 60);
        expect(differenceLinkExpiry(NOW).getTime() - NOW.getTime()).toBe(DIFFERENCE_LINK_MINUTES * 60_000);
        // rounded down to whole seconds, like Stripe's expires_at
        expect(differenceLinkExpiry(new Date("2027-01-10T00:00:00.750Z")).getMilliseconds()).toBe(0);
    });

    it("tells members about the 24 hours on the form (P2-03 item 1)", () => {
        expect(MEMBERSHIP_CHECK_FAILED_NOTE).toContain("24 hours");
        expect(MEMBERSHIP_CHECK_FAILED_NOTE).toContain("difference");
    });

    it("builds a card-only session for exactly the difference, marked as a difference payment", () => {
        const expiresAt = differenceLinkExpiry(NOW);
        const params = buildDifferenceCheckoutParams(
            {
                registrationId: ID,
                publicRef: REF,
                email: "sam@example.com",
                ticketOption: "conference_only",
                tier: "early_bird",
                amount: toCents(15000),
                fullPrice: toCents(78500),
                memberPrice: toCents(63500),
                expiresAt,
            },
            "https://ganz.example",
        );

        expect(params).toMatchObject({
            mode: "payment",
            allowed_payment_method_types: ["card"],
            customer_email: "sam@example.com",
            client_reference_id: ID,
            metadata: buildDifferenceCheckoutMetadata(ID),
            payment_intent_data: { metadata: buildDifferenceCheckoutMetadata(ID), receipt_email: "sam@example.com" },
            expires_at: Math.floor(expiresAt.getTime() / 1000),
            success_url: `https://ganz.example/register/success?ref=${REF}&for=difference`,
            cancel_url: `https://ganz.example/register/cancelled?ref=${REF}&for=difference`,
        });
        expect(params.line_items?.[0]?.price_data).toMatchObject({ currency: "aud", unit_amount: 15000 });
        expect(params.line_items?.[0]?.price_data?.product_data?.description).toContain("($785) minus the member price you've already paid ($635)");
    });

    it("uses a fresh idempotency key for each attempt", () => {
        expect(differenceIdempotencyKey(ID, "one")).toBe(`difference:${ID}:one`);
        expect(differenceIdempotencyKey(ID, "one")).not.toBe(differenceIdempotencyKey(ID, "two"));
        expect(differenceReturnUrl("http://localhost:3000", "success", REF)).toBe(`http://localhost:3000/register/success?ref=${REF}&for=difference`);
    });

    it("only shows the URL while the link can still be paid", () => {
        const row = (overrides: Partial<DifferenceLinkRow>): DifferenceLinkRow => ({
            id: "link-1",
            checkout_url: "https://checkout.stripe.com/c/pay/cs_test_1",
            amount_cents: 15000,
            full_price_cents: 78500,
            expires_at: "2027-01-10T12:00:00Z",
            status: "open",
            paid_at: null,
            refunded_amount_cents: 0,
            created_at: "2027-01-09T12:00:00Z",
            ...overrides,
        });

        const open = toDifferenceLink(row({}), NOW);
        expect(open).toMatchObject({ url: "https://checkout.stripe.com/c/pay/cs_test_1", isPastDeadline: false, amountText: "$150" });

        const late = toDifferenceLink(row({}), new Date("2027-01-10T12:00:01Z"));
        expect(late).toMatchObject({ url: null, isPastDeadline: true, status: "open" });

        const expired = toDifferenceLink(row({ status: "expired" }), NOW);
        expect(expired).toMatchObject({ url: null, statusLabel: "Expired" });

        expect(openDifferenceLink({ quote: null, links: [expired, open] })).toBe(open);
        expect(openDifferenceLink({ quote: null, links: [expired] })).toBeNull();
    });
});

describe("requestMembershipDifference", () => {
    const QUOTE = { data: [{ amount_cents: 15000, full_price_cents: 78500, previous_links: 0 }], error: null };
    const REGISTRATION = {
        data: { public_ref: REF, email: "sam@example.com", ticket_option: "conference_only", tier: "early_bird", price_cents: 63500, livemode: false },
        error: null,
    };

    beforeEach(() => {
        mocks.rpc.mockImplementation(async (name: string) => (name === "membership_difference_quote" ? QUOTE : { data: "link-1", error: null }));
        mocks.registrationRow.mockResolvedValue(REGISTRATION);
        mocks.createSession.mockResolvedValue({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" });
        mocks.expireSession.mockResolvedValue({});
    });

    it("makes a Stripe link for the quoted difference and records it", async () => {
        const result = await requestMembershipDifference({ registrationId: ID });

        expect(result).toMatchObject({ ok: true, url: "https://checkout.stripe.com/c/pay/cs_test_1" });
        const [params, options] = mocks.createSession.mock.calls[0];
        expect(params.line_items[0].price_data.unit_amount).toBe(15000);
        expect(options.idempotencyKey).toMatch(new RegExp(`^difference:${ID}:`));
        expect(mocks.rpc).toHaveBeenCalledWith("record_difference_checkout", {
            p_registration_id: ID,
            p_session_id: "cs_test_1",
            p_checkout_url: "https://checkout.stripe.com/c/pay/cs_test_1",
            p_amount_cents: 15000,
            p_expires_at: params.expires_at && new Date(params.expires_at * 1000).toISOString(),
            p_livemode: false,
        });
        expect(mocks.revalidatePath).toHaveBeenCalledWith("/admin", "layout");
        expect(mocks.expireSession).not.toHaveBeenCalled();
        // the link is emailed to them (after the response)
        expect(vi.mocked(console.log).mock.calls.flat().join(" ")).toMatch(/sending membership_difference_requested/);
    });

    it("expires the session straight away when it can't be recorded", async () => {
        mocks.rpc.mockImplementation(async (name: string) =>
            name === "membership_difference_quote" ? QUOTE : { data: null, error: { code: "P0001", message: "link_already_open" } },
        );

        const result = await requestMembershipDifference({ registrationId: ID });

        expect(result).toMatchObject({ ok: false, error: { message: "There's already a link waiting to be paid." } });
        expect(mocks.expireSession).toHaveBeenCalledWith("cs_test_1");
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("explains why there's nothing to charge, without calling Stripe", async () => {
        mocks.rpc.mockResolvedValue({ data: null, error: { code: "P0001", message: "not_awaiting_verification" } });

        const result = await requestMembershipDifference({ registrationId: ID });

        expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/isn't waiting for a membership check/) } });
        expect(mocks.createSession).not.toHaveBeenCalled();
    });

    it("won't charge a test registration with a live key", async () => {
        mocks.getStripe.mockReturnValue({ stripe: { checkout: { sessions: { create: mocks.createSession } } }, mode: "live" });

        const result = await requestMembershipDifference({ registrationId: ID });

        expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/same mode/) } });
        expect(mocks.createSession).not.toHaveBeenCalled();
    });

    it("refuses a non-admin before doing anything", async () => {
        mocks.getCurrentUser.mockResolvedValue({ id: "user-2", app_metadata: {} });
        expect(await requestMembershipDifference({ registrationId: ID })).toMatchObject({ ok: false });
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
});

describe("closeOpenDifferenceLink", () => {
    const client = (link: { checkout_session_id: string } | null) =>
        ({
            from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: link, error: null }) }) }) }) }),
        }) as unknown as Parameters<typeof closeOpenDifferenceLink>[0];

    it("has nothing to do without an open link", async () => {
        expect(await closeOpenDifferenceLink(client(null), ID, "test")).toEqual({ kind: "closed" });
        expect(mocks.retrieveSession).not.toHaveBeenCalled();
    });

    it("expires an open link", async () => {
        mocks.retrieveSession.mockResolvedValue({ status: "open" });
        expect(await closeOpenDifferenceLink(client({ checkout_session_id: "cs_test_1" }), ID, "test")).toEqual({ kind: "closed" });
        expect(mocks.expireSession).toHaveBeenCalledWith("cs_test_1");
    });

    it("stops when the person has just paid", async () => {
        mocks.retrieveSession.mockResolvedValue({ status: "complete" });
        expect(await closeOpenDifferenceLink(client({ checkout_session_id: "cs_test_1" }), ID, "test")).toEqual({ kind: "paid" });
        expect(mocks.expireSession).not.toHaveBeenCalled();
    });

    it("rechecks when expiring fails, in case they paid in between", async () => {
        mocks.retrieveSession.mockResolvedValueOnce({ status: "open" }).mockResolvedValueOnce({ status: "complete" });
        mocks.expireSession.mockRejectedValue(new Error("session is not open"));
        expect(await closeOpenDifferenceLink(client({ checkout_session_id: "cs_test_1" }), ID, "test")).toEqual({ kind: "paid" });
    });

    it("reports an error when Stripe can't be reached", async () => {
        mocks.retrieveSession.mockRejectedValue(new Error("network"));
        expect(await closeOpenDifferenceLink(client({ checkout_session_id: "cs_test_1" }), ID, "test")).toMatchObject({ kind: "error" });
    });
});
