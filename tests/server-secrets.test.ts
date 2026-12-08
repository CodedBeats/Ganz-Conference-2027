// @vitest-environment node
/**
 * Secrets stay on the server (P2-25).
 *
 * Every file that mentions a secret's variable name must be `server-only` (or a route handler, which
 * the browser can't import), and no client component may reach a `server-only` file through its
 * imports. Server action files (`"use server"`) are where the walk stops: Next.js swaps them for
 * remote-call stubs in the browser bundle.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const SECRET_NAMES = ["SUPABASE_SECRET_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "RESEND_API_KEY", "CRON_SECRET"];

const sourceFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(path);
        return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
    });

const FILES = sourceFiles(SRC);
const source = new Map(FILES.map((path) => [path, readFileSync(path, "utf8")]));
const shortName = (path: string) => relative(ROOT, path).split(sep).join("/");

// Rough comment stripping: enough that a doc comment naming a variable doesn't count as reading it
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const isServerOnly = (code: string) => /^import ["']server-only["'];?$/m.test(code);
const isUseClient = (code: string) => /^["']use client["'];?/.test(code.trimStart());
const isUseServer = (code: string) => /^["']use server["'];?/.test(code.trimStart());
const isRouteHandler = (path: string) => /[\\/]app[\\/].*[\\/]route\.ts$/.test(path);

// Static imports and re-exports (skipping `import type`), side-effect imports and dynamic imports
const IMPORT = /^[ \t]*(?:import|export)\s+(type\s+)?(?:[^;'"]*?\bfrom\s*)?["']([^"']+)["']/gm;
const DYNAMIC_IMPORT = /\bimport\(\s*["']([^"']+)["']\s*\)/g;

function resolveLocal(from: string, specifier: string): string | null {
    let base: string;
    if (specifier.startsWith("@/")) base = join(SRC, specifier.slice(2));
    else if (specifier.startsWith(".")) base = resolve(dirname(from), specifier);
    else return null;
    const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")];
    return candidates.find((candidate) => source.has(candidate) && existsSync(candidate)) ?? null;
}

function localImports(path: string): string[] {
    const code = withoutComments(source.get(path) ?? "");
    const specifiers = [
        ...[...code.matchAll(IMPORT)].filter((match) => !match[1]).map((match) => match[2]),
        ...[...code.matchAll(DYNAMIC_IMPORT)].map((match) => match[1]),
    ];
    return specifiers.map((specifier) => resolveLocal(path, specifier)).filter((resolved) => resolved !== null);
}

/** Every local file a client component pulls into the browser bundle, stopping at server actions. */
function browserReachable(entry: string): Set<string> {
    const seen = new Set<string>();
    const queue = [entry];
    while (queue.length) {
        const path = queue.pop()!;
        if (seen.has(path)) continue;
        seen.add(path);
        if (path !== entry && isUseServer(source.get(path) ?? "")) continue;
        queue.push(...localImports(path));
    }
    return seen;
}

const CLIENT_FILES = FILES.filter((path) => isUseClient(source.get(path) ?? ""));

describe("secret environment variables", () => {
    const readers = FILES.filter((path) => {
        const code = withoutComments(source.get(path) ?? "");
        return SECRET_NAMES.some((name) => code.includes(name));
    });

    it("are found where expected (the check is looking at real code)", () => {
        expect(readers.map(shortName)).toEqual(
            expect.arrayContaining(["src/lib/supabase/admin.ts", "src/lib/stripe/server.ts", "src/lib/email.ts", "src/lib/cron.ts"]),
        );
    });

    it.each(readers.map(shortName))("%s is server-only", (name) => {
        const path = join(ROOT, name);
        expect(isServerOnly(source.get(path) ?? "") || isRouteHandler(path)).toBe(true);
    });
});

describe("client components", () => {
    it("are found, and the import walk follows their imports", () => {
        expect(CLIENT_FILES.length).toBeGreaterThan(10);
        const form = join(SRC, "components", "register", "RegistrationForm.tsx");
        expect([...browserReachable(form)].map(shortName)).toContain("src/lib/registration/formData.ts");
    });

    it.each(CLIENT_FILES.map(shortName))("%s never reaches a server-only file", (name) => {
        const leaks = [...browserReachable(join(ROOT, name))].filter((path) => isServerOnly(source.get(path) ?? ""));
        expect(leaks.map(shortName)).toEqual([]);
    });
});
