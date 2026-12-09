/**
 * The pages people land on after Stripe Checkout (P2-18): what each registration status shows, the
 * reference check, the lookup's privacy, the rendered page, and the "processing" refresh.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
    createAdminClient: vi.fn(),
    refresh: vi.fn(),
    getPageContent: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/lib/content/getPageContent", () => ({ getPageContent: mocks.getPageContent }));
vi.mock("@/components/cms/CmsPage", () => ({ CmsPage: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/layout/Navbar", () => ({ Navbar: () => <nav /> }));
vi.mock("@/components/layout/Footer", () => ({ Footer: () => <footer /> }));

import { APPROVAL_TURNAROUND, CHECKOUT_HOLD_GRACE_MINUTES } from "../src/lib/registration/config";
import {
    isDifferenceReturn,
    parsePublicRef,
    refreshesItself,
    RETURN_PAGE_COPY,
    RETURN_PAGE_REFRESH,
    TEST_REGISTRATION_NOTE,
    toReturnPageState,
    type ReturnPageLookup,
    type ReturnPageRegistration,
} from "../src/lib/registration/returnPage";
import { getReturnPageRegistration } from "../src/lib/registration/returnPage.server";
import { REGISTRATION_STATUSES, type RegistrationStatus } from "../src/lib/registration/status";
import { PaymentStatusRefresher } from "../src/components/register/PaymentStatusRefresher";
import { ReturnPageView } from "../src/components/register/ReturnPageView";

const REF = "0123456789abcdef0123456789abcdef";
const NOW = new Date("2027-01-10T09:20:00Z");

const registration = (overrides: Partial<ReturnPageRegistration> = {}): ReturnPageRegistration => ({
    status: "pending_payment",
    ticketOption: "conference_workshop",
    audience: "member",
    tier: "early_bird",
    priceCents: 108500,
    checkoutExpiresAt: new Date("2027-01-10T09:35:00Z"),
    livemode: true,
    ...overrides,
});

const found = (overrides: Partial<ReturnPageRegistration> = {}): ReturnPageLookup => ({ kind: "found", registration: registration(overrides) });

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("parsePublicRef", () => {
    it("accepts a 32-character hex reference", () => {
        expect(parsePublicRef(REF)).toBe(REF);
        expect(parsePublicRef(` ${REF.toUpperCase()} `)).toBe(REF);
    });

    it("rejects anything else before it reaches the database", () => {
        for (const value of [undefined, "", "abc", `${REF}0`, REF.replace("0", "g"), "' or 1=1 --", [REF, REF]]) {
            expect(parsePublicRef(value)).toBeNull();
        }
    });
});

describe("toReturnPageState", () => {
    it("shows the real status of a paid registration, whichever page Stripe sent them to", () => {
        const paid: [RegistrationStatus, string][] = [
            ["confirmed", "confirmed"],
            ["awaiting_verification", "membership_check"],
            ["approved", "approved"],
            ["rejected", "membership_not_verified"],
            ["refunded", "refunded"],
            ["cancelled", "cancelled"],
        ];
        for (const [status, state] of paid) {
            expect(toReturnPageState(found({ status }), "success", NOW)).toBe(state);
            expect(toReturnPageState(found({ status }), "cancelled", NOW)).toBe(state);
        }
    });

    it("waits for the webhook on the success page while the checkout window is open", () => {
        expect(toReturnPageState(found(), "success", NOW)).toBe("processing");

        // still waiting just inside the grace period after expiry
        const justExpired = new Date("2027-01-10T09:35:00Z");
        const insideGrace = new Date(justExpired.getTime() + (CHECKOUT_HOLD_GRACE_MINUTES - 1) * 60_000);
        expect(toReturnPageState(found(), "success", insideGrace)).toBe("processing");
    });

    it("says the payment didn't go through once the window has passed, or on the cancel page", () => {
        const pastGrace = new Date(Date.parse("2027-01-10T09:35:00Z") + (CHECKOUT_HOLD_GRACE_MINUTES + 1) * 60_000);
        expect(toReturnPageState(found(), "success", pastGrace)).toBe("not_completed");
        expect(toReturnPageState(found(), "cancelled", NOW)).toBe("not_completed");
        expect(toReturnPageState(found({ status: "abandoned" }), "success", NOW)).toBe("not_completed");
    });

    it("waits for the conversion after paying the difference, and says so when they cancelled (P2-23b)", () => {
        const awaiting = found({ status: "awaiting_verification" });
        expect(toReturnPageState(awaiting, "success", NOW, { isDifference: true })).toBe("processing");
        expect(toReturnPageState(awaiting, "cancelled", NOW, { isDifference: true })).toBe("difference_not_paid");
        // once converted, the real status shows
        expect(toReturnPageState(found({ status: "confirmed", audience: "non_member" }), "success", NOW, { isDifference: true })).toBe("confirmed");
        expect(toReturnPageState(found({ status: "approved" }), "cancelled", NOW, { isDifference: true })).toBe("approved");
    });

    it("only treats ?for=difference as a difference return", () => {
        expect(isDifferenceReturn("difference")).toBe(true);
        for (const value of [undefined, "", "Difference", ["difference"]]) expect(isDifferenceReturn(value)).toBe(false);
    });

    it("passes not found and unavailable through", () => {
        expect(toReturnPageState({ kind: "not_found" }, "success", NOW)).toBe("not_found");
        expect(toReturnPageState({ kind: "unavailable" }, "cancelled", NOW)).toBe("unavailable");
    });

    it("has a state for every status", () => {
        for (const status of REGISTRATION_STATUSES) {
            expect(RETURN_PAGE_COPY[toReturnPageState(found({ status }), "success", NOW)]).toBeDefined();
        }
    });
});

describe("RETURN_PAGE_COPY", () => {
    it("tells members how long the membership check takes (P2-03 item 3)", () => {
        expect(RETURN_PAGE_COPY.membership_check.paragraphs.join(" ")).toContain(APPROVAL_TURNAROUND.label);
    });

    it("offers another try only when nothing was paid", () => {
        const withTryAgain = Object.entries(RETURN_PAGE_COPY)
            .filter(([, copy]) => copy.actions.some((action) => action === "try_again"))
            .map(([state]) => state);
        expect(withTryAgain).toEqual(["not_completed"]);
    });

    it("only refreshes while waiting", () => {
        const refreshing = Object.keys(RETURN_PAGE_COPY).filter((state) => refreshesItself(state as keyof typeof RETURN_PAGE_COPY));
        expect(refreshing.sort()).toEqual(["processing", "unavailable"]);
    });
});

describe("getReturnPageRegistration", () => {
    const select = vi.fn();
    const eq = vi.fn();
    const maybeSingle = vi.fn();

    beforeEach(() => {
        mocks.createAdminClient.mockReturnValue({ from: () => ({ select }) });
        select.mockReturnValue({ eq });
        eq.mockReturnValue({ maybeSingle });
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("doesn't query the database for a missing or malformed reference", async () => {
        expect(await getReturnPageRegistration(null)).toEqual({ kind: "not_found" });
        expect(mocks.createAdminClient).not.toHaveBeenCalled();
    });

    it("reads only the status and ticket fields, never personal details", async () => {
        maybeSingle.mockResolvedValue({
            data: {
                status: "confirmed",
                ticket_option: "conference_only",
                audience: "non_member",
                tier: "full",
                price_cents: 73500,
                checkout_expires_at: "2027-01-10T09:35:00Z",
                livemode: false,
            },
            error: null,
        });

        const lookup = await getReturnPageRegistration(REF);
        expect(eq).toHaveBeenCalledWith("public_ref", REF);
        const columns = String(select.mock.calls[0][0]).split(",").map((column) => column.trim());
        expect(columns.sort()).toEqual(["audience", "checkout_expires_at", "livemode", "price_cents", "status", "ticket_option", "tier"]);
        expect(lookup).toEqual({
            kind: "found",
            registration: {
                status: "confirmed",
                ticketOption: "conference_only",
                audience: "non_member",
                tier: "full",
                priceCents: 73500,
                checkoutExpiresAt: new Date("2027-01-10T09:35:00Z"),
                livemode: false,
            },
        });
    });

    it("reports an unknown reference as not found", async () => {
        maybeSingle.mockResolvedValue({ data: null, error: null });
        expect(await getReturnPageRegistration(REF)).toEqual({ kind: "not_found" });
    });

    it("reports a database problem as unavailable, so the page tries again", async () => {
        maybeSingle.mockResolvedValue({ data: null, error: { code: "08006", message: "connection failure" } });
        expect(await getReturnPageRegistration(REF)).toEqual({ kind: "unavailable" });
        mocks.createAdminClient.mockReturnValue(null);
        expect(await getReturnPageRegistration(REF)).toEqual({ kind: "unavailable" });
    });
});

describe("ReturnPageView", () => {
    const showRegistration = (row: Record<string, unknown> | null) => {
        mocks.createAdminClient.mockReturnValue({
            from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }) }),
        });
    };
    const row = (overrides: Record<string, unknown> = {}) => ({
        status: "confirmed",
        ticket_option: "conference_only",
        audience: "non_member",
        tier: "early_bird",
        price_cents: 63500,
        checkout_expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
        livemode: true,
        ...overrides,
    });

    beforeEach(() => {
        mocks.getPageContent.mockResolvedValue({ registrations: undefined, footer: undefined });
    });

    it("confirms a paid non-member, with the ticket and amount", async () => {
        showRegistration(row());
        render(await ReturnPageView({ page: "success", publicRef: REF }));

        expect(screen.getByRole("heading", { level: 1, name: "You're registered!" })).toBeTruthy();
        expect(screen.getByText("Three-day conference only")).toBeTruthy();
        expect(screen.getByText("$635")).toBeTruthy();
        expect(screen.queryByText(TEST_REGISTRATION_NOTE)).toBeNull();
        expect(screen.queryByRole("status")).toBeNull();
    });

    it("tells a paid member their membership is being checked", async () => {
        showRegistration(row({ status: "awaiting_verification", audience: "member", price_cents: 48500 }));
        render(await ReturnPageView({ page: "success", publicRef: REF }));

        expect(screen.getByText(/your payment has gone through/i)).toBeTruthy();
        expect(screen.getByText(new RegExp(APPROVAL_TURNAROUND.label))).toBeTruthy();
    });

    it("shows a processing state that refreshes itself while the webhook is on its way", async () => {
        showRegistration(row({ status: "pending_payment" }));
        render(await ReturnPageView({ page: "success", publicRef: REF }));

        expect(screen.getByRole("heading", { level: 1, name: "Finishing your payment…" })).toBeTruthy();
        expect(screen.getByRole("status").textContent).toContain(RETURN_PAGE_REFRESH.checking);
    });

    it("offers another try on the cancel page", async () => {
        showRegistration(row({ status: "pending_payment" }));
        render(await ReturnPageView({ page: "cancelled", publicRef: REF }));

        expect(screen.getByRole("heading", { level: 1, name: "Your payment didn't go through" })).toBeTruthy();
        expect(screen.getByRole("link", { name: "Try again" }).getAttribute("href")).toBe("/register");
        expect(screen.queryByText("$635")).toBeNull();
    });

    it("labels a test registration (staging, or the pre-launch preview)", async () => {
        showRegistration(row({ livemode: false }));
        render(await ReturnPageView({ page: "success", publicRef: REF }));
        expect(screen.getByText(TEST_REGISTRATION_NOTE)).toBeTruthy();
    });

    it("looks the same for an unknown reference and a malformed one", async () => {
        showRegistration(null);
        const { container: unknown } = render(await ReturnPageView({ page: "success", publicRef: REF }));
        const unknownHtml = unknown.innerHTML;
        cleanup();

        const { container: malformed } = render(await ReturnPageView({ page: "success", publicRef: null }));
        expect(malformed.innerHTML).toBe(unknownHtml);
        expect(screen.getByRole("heading", { level: 1, name: "We couldn't find that registration" })).toBeTruthy();
    });
});

describe("PaymentStatusRefresher", () => {
    it("asks the server for the latest status on an interval", () => {
        vi.useFakeTimers();
        render(<PaymentStatusRefresher intervalMs={1_000} maxWaitMs={10_000} />);

        expect(mocks.refresh).not.toHaveBeenCalled();
        act(() => vi.advanceTimersByTime(3_000));
        expect(mocks.refresh).toHaveBeenCalledTimes(3);
    });

    it("stops after the limit and says it's taking longer than usual", () => {
        vi.useFakeTimers();
        render(<PaymentStatusRefresher intervalMs={1_000} maxWaitMs={5_000} />);

        act(() => vi.advanceTimersByTime(20_000));
        expect(mocks.refresh).toHaveBeenCalledTimes(4);
        expect(screen.getByRole("status").textContent).toBe(RETURN_PAGE_REFRESH.timedOut);
    });

    it("stops refreshing once the page no longer shows it", () => {
        vi.useFakeTimers();
        const { unmount } = render(<PaymentStatusRefresher intervalMs={1_000} maxWaitMs={10_000} />);
        act(() => vi.advanceTimersByTime(2_000));
        unmount();
        act(() => vi.advanceTimersByTime(5_000));
        expect(mocks.refresh).toHaveBeenCalledTimes(2);
    });
});
