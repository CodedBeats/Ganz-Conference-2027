// @vitest-environment node
/**
 * The Admin -> Tickets actions are public POST endpoints like every server action, so each one
 * checks for the admin itself before touching the database (P2-26). The SQL functions check again
 * (`tests/db/pricing-admin.db.test.ts`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    getCurrentUser: vi.fn(),
    createClient: vi.fn(),
    revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/auth", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/auth")>()),
    getCurrentUser: mocks.getCurrentUser,
}));

import { saveCapacity, saveTicketPricing, setSalesPaused } from "../src/lib/registration/actions";
import type { PricingFormInput } from "../src/lib/registration/pricingForm";

const nonAdmin: Partial<User> = { id: "user-1", email: "someone@example.com", app_metadata: {} };

beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

// The input never gets looked at: the admin check comes first
const ACTIONS = [
    ["saveTicketPricing", () => saveTicketPricing({} as PricingFormInput), /permission to change prices/],
    ["saveCapacity", () => saveCapacity({ setting: "workshop", capacity: "60" }), /permission/],
    ["setSalesPaused", () => setSalesPaused({ paused: true }), /permission to pause or resume/],
] as const;

describe("the Admin -> Tickets actions", () => {
    it.each(ACTIONS)("%s refuses a signed-out caller without touching the database", async (_name, run) => {
        mocks.getCurrentUser.mockResolvedValue(null);
        expect(await run()).toMatchObject({ ok: false, error: { message: expect.stringMatching(/no longer signed in/) } });
        expect(mocks.createClient).not.toHaveBeenCalled();
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it.each(ACTIONS)("%s refuses a signed-in non-admin without touching the database", async (_name, run, message) => {
        mocks.getCurrentUser.mockResolvedValue(nonAdmin);
        expect(await run()).toMatchObject({ ok: false, error: { message: expect.stringMatching(message) } });
        expect(mocks.createClient).not.toHaveBeenCalled();
        expect(mocks.revalidatePath).not.toHaveBeenCalled();
        // the log names the user by id, never by email
        expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).toContain("user-1");
        expect(vi.mocked(console.warn).mock.calls.flat().join(" ")).not.toContain("someone@example.com");
    });
});
