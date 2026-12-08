// @vitest-environment node
/**
 * `getPricing` reports its own failures as `isAvailable: false`, but lets Next's internal signals
 * through: while the build prerenders a page, reading cookies throws "dynamic server usage", which
 * Next needs to see to mark the page dynamic (it used to be swallowed and logged as an error).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DynamicServerError } from "next/dist/client/components/hooks-server-context";

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { getPricing } from "../src/lib/registration/queries.server";

afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

describe("getPricing", () => {
    it("reports a failure of its own as unavailable, and logs it", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        mocks.createClient.mockRejectedValue(new Error("connection refused"));

        await expect(getPricing()).resolves.toEqual({ isAvailable: false });
        expect(logged).toHaveBeenCalledWith("[getPricing] couldn't load pricing (Error / connection refused)");
    });

    it("rethrows Next's dynamic-usage signal instead of logging it", async () => {
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const signal = new DynamicServerError("Route / couldn't be rendered statically because it used `cookies`.");
        mocks.createClient.mockRejectedValue(signal);

        await expect(getPricing()).rejects.toBe(signal);
        expect(logged).not.toHaveBeenCalled();
    });
});
