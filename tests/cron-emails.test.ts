// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ retryUnsentEmails: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/registration/emailDelivery.server", () => ({ retryUnsentEmails: mocks.retryUnsentEmails }));

import { GET } from "../src/app/api/cron/emails/route";
import { isAuthorizedCronRequest } from "../src/lib/cron";

const request = (authorization?: string) =>
    new Request("http://localhost:3000/api/cron/emails", { headers: authorization ? { authorization } : {} });

describe("isAuthorizedCronRequest", () => {
    it("only accepts Vercel's bearer header with the configured secret", () => {
        expect(isAuthorizedCronRequest("Bearer s3cret", "s3cret")).toBe(true);
        expect(isAuthorizedCronRequest("Bearer wrong", "s3cret")).toBe(false);
        expect(isAuthorizedCronRequest("s3cret", "s3cret")).toBe(false);
        expect(isAuthorizedCronRequest(null, "s3cret")).toBe(false);
    });

    it("accepts nothing when no secret is configured", () => {
        expect(isAuthorizedCronRequest("Bearer ", "")).toBe(false);
        expect(isAuthorizedCronRequest("Bearer undefined", undefined)).toBe(false);
    });
});

describe("GET /api/cron/emails", () => {
    beforeEach(() => {
        vi.stubEnv("CRON_SECRET", "s3cret");
        vi.spyOn(console, "log").mockImplementation(() => {});
        mocks.retryUnsentEmails.mockResolvedValue({ found: 2, sent: 1, failed: 1 });
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
        mocks.retryUnsentEmails.mockReset();
    });

    it("refuses a call without the secret, retrying nothing", async () => {
        const response = await GET(request("Bearer nope"));
        expect(response.status).toBe(401);
        expect(mocks.retryUnsentEmails).not.toHaveBeenCalled();
    });

    it("retries a batch of unsent emails and reports the counts", async () => {
        const response = await GET(request("Bearer s3cret"));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ found: 2, sent: 1, failed: 1 });
        expect(mocks.retryUnsentEmails).toHaveBeenCalledWith(10);
    });
});
