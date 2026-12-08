import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthApiError } from "@supabase/supabase-js";
import { describeError, handleError, isPostgrestError } from "../src/lib/errors";

const postgrestError = (code: string) => ({ message: "raw db message", code, details: null, hint: null });

beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("isPostgrestError", () => {
    it("recognises PostgREST error objects", () => {
        expect(isPostgrestError(postgrestError("23505"))).toBe(true);
    });

    it("rejects other values", () => {
        expect(isPostgrestError(new Error("boom"))).toBe(false);
        expect(isPostgrestError({ code: "23505", message: "no details or hint" })).toBe(false);
        expect(isPostgrestError(null)).toBe(false);
        expect(isPostgrestError("23505")).toBe(false);
    });
});

describe("handleError", () => {
    it.each(["23505", "23503", "23514", "23502", "22P02", "42501", "PGRST116"])(
        "explains DB code %s in plain English with a next step",
        (code) => {
            const handled = handleError(postgrestError(code), "test");

            expect(handled.code).toBe(code);
            expect(handled.message).not.toBe("Something went wrong. Please try again.");
            expect(handled.message).not.toContain(code);
            expect(handled.hint).toBeTruthy();
            expect(handled.codeMeaning).toBeTruthy();
        },
    );

    it("maps a duplicate value to unique-value copy", () => {
        expect(handleError(postgrestError("23505"), "test").message).toBe(
            "Another item already uses this value, and it has to be unique.",
        );
    });

    it("falls back for unknown DB codes, keeping the code and the raw message as its meaning", () => {
        expect(handleError(postgrestError("99999"), "test")).toEqual({
            message: "Something went wrong. Please try again.",
            hint: expect.stringContaining("Try again"),
            code: "99999",
            codeMeaning: "raw db message",
        });
    });

    it("still maps known auth errors without a hint", () => {
        const error = new AuthApiError("Invalid login credentials", 400, "invalid_credentials");

        expect(handleError(error, "login")).toEqual({
            message: "Incorrect email or password.",
            hint: null,
            code: "invalid_credentials",
            codeMeaning: null,
        });
    });

    it("falls back for anything else, keeps its message as details and logs with the context", () => {
        expect(handleError(new Error("boom"), "somewhere")).toEqual({
            message: "Something went wrong. Please try again.",
            hint: expect.any(String),
            code: null,
            codeMeaning: "boom",
        });
        expect(handleError(42, "somewhere").codeMeaning).toBeNull();
        expect(console.error).toHaveBeenCalledWith("[somewhere] Error / boom");
    });

    it("never logs a DB error's details or hint, which can hold the row's values", () => {
        handleError({ message: "duplicate key value", code: "23505", details: "Key (email)=(sam@example.com) exists.", hint: "sam@example.com" }, "test");

        const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
        expect(logged).toBe("[test] 23505 / duplicate key value");
        expect(logged).not.toContain("sam@example.com");
    });
});

describe("describeError", () => {
    it("keeps a Stripe error to its type, code, parameter, status and request id", () => {
        const stripeError = Object.assign(new Error("Invalid email address: sam@example.com"), {
            type: "StripeInvalidRequestError",
            code: "email_invalid",
            param: "customer_email",
            statusCode: 400,
            requestId: "req_123",
            raw: { message: "Invalid email address: sam@example.com" },
        });

        const described = describeError(stripeError);
        expect(described).toBe("StripeInvalidRequestError / email_invalid / customer_email / 400 / req_123");
        expect(described).not.toContain("sam@example.com");
    });

    it("keeps an auth error to its code and message", () => {
        expect(describeError(new AuthApiError("Invalid login credentials", 400, "invalid_credentials"))).toBe(
            "invalid_credentials / Invalid login credentials",
        );
    });

    it("describes other errors by name and message, and anything else as unknown", () => {
        expect(describeError(new TypeError("fetch failed"))).toBe("TypeError / fetch failed");
        expect(describeError({ message: "storage object not found" })).toBe("storage object not found");
        expect(describeError(null)).toBe("unknown error");
        expect(describeError("boom")).toBe("unknown error");
        expect(describeError({ details: "sam@example.com" })).toBe("unknown error");
    });
});
