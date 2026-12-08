// @vitest-environment node
/**
 * No personal data or whole error objects in the server logs (P2-25).
 *
 * Logs end up in Vercel, outside GANZ's control, so they carry ids and error codes only: never a
 * person's email, name or phone, and never a whole error, whose details can hold row values or what
 * was sent to Stripe. Errors are logged through `describeError` (`src/lib/errors.ts`).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(process.cwd(), "src");

const sourceFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(path);
        return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
    });

const LOG_CALL = /console\.(?:log|warn|error|info|debug)\(([\s\S]*?)\);/g;

const logCalls = sourceFiles(SRC).flatMap((path) => {
    const name = relative(process.cwd(), path).split(sep).join("/");
    return [...readFileSync(path, "utf8").matchAll(LOG_CALL)].map((match) => ({ name, args: match[1] }));
});

describe("server logs", () => {
    it("are found (the check is looking at real code)", () => {
        expect(logCalls.length).toBeGreaterThan(50);
    });

    it("never mention a person's email, name or phone", () => {
        const offenders = logCalls.filter(({ args }) => /\.email\b|\bemail\}|full_?name|fullName|\.phone\b/i.test(args));
        expect(offenders).toEqual([]);
    });

    it("never pass a whole error or stringify one", () => {
        // a bare `error` / `err` argument after the message, or JSON.stringify of anything
        const offenders = logCalls.filter(({ args }) => /,\s*(?:error|err|e|[a-zA-Z]+Error)\s*$|JSON\.stringify/.test(args.trim()));
        expect(offenders).toEqual([]);
    });
});
