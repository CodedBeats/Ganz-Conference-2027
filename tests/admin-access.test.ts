// @vitest-environment node
/**
 * The admin is for the admin only (P2-25): a signed-in non-admin gets a 404 for the layout and the
 * main page before anything is loaded, and every other admin page and route checks for itself.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
    getUser: vi.fn(),
    redirect: vi.fn((path: string) => {
        throw new Error(`redirect:${path}`);
    }),
    notFound: vi.fn(() => {
        throw new Error("notFound");
    }),
    getAwaitingVerificationCount: vi.fn(),
    getFiles: vi.fn(),
    getPricing: vi.fn(),
    getPricingHistory: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: mocks.notFound }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { getUser: mocks.getUser } }) }));
vi.mock("@/lib/registration/attendees.server", () => ({ getAwaitingVerificationCount: mocks.getAwaitingVerificationCount }));
vi.mock("@/lib/content/getFiles", () => ({ getFiles: mocks.getFiles }));
vi.mock("@/lib/registration/queries.server", () => ({
    getPricing: mocks.getPricing,
    getPricingHistory: mocks.getPricingHistory,
}));

import AdminLayout from "../src/app/admin/layout";
import AdminPage from "../src/app/admin/page";

const signedInAs = (role: string | undefined) =>
    mocks.getUser.mockResolvedValue({ data: { user: { id: "user-1", email: "someone@example.com", app_metadata: { role } } as Partial<User> } });
const signedOut = () => mocks.getUser.mockResolvedValue({ data: { user: null } });

afterEach(() => {
    vi.clearAllMocks();
});

const renderLayout = () => AdminLayout({ children: null, params: Promise.resolve({}) } as Parameters<typeof AdminLayout>[0]);

describe("admin layout and main page", () => {
    it.each([
        ["layout", renderLayout],
        ["main page", () => AdminPage()],
    ])("the %s gives a signed-in non-admin a 404 and loads nothing", async (_label, render) => {
        signedInAs("editor");
        await expect(render()).rejects.toThrow("notFound");

        expect(mocks.getAwaitingVerificationCount).not.toHaveBeenCalled();
        expect(mocks.getFiles).not.toHaveBeenCalled();
        expect(mocks.getPricing).not.toHaveBeenCalled();
        expect(mocks.getPricingHistory).not.toHaveBeenCalled();
    });

    it("sends a signed-out visitor to /login", async () => {
        signedOut();
        await expect(renderLayout()).rejects.toThrow("redirect:/login");
    });

    it("loads the awaiting-verification badge for the admin", async () => {
        signedInAs("admin");
        mocks.getAwaitingVerificationCount.mockResolvedValue(2);
        await expect(renderLayout()).resolves.toBeTruthy();
        expect(mocks.getAwaitingVerificationCount).toHaveBeenCalledOnce();
    });
});

describe("every admin page and route checks for the admin itself", () => {
    const ADMIN_DIR = join(process.cwd(), "src", "app", "admin");
    // Pages that render nothing of their own: the old path's redirect and the loading skeletons
    const NO_CHECK_NEEDED = new Set(["registrations/page.tsx"]);

    const files = (dir: string): string[] =>
        readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
            entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)],
        );
    const adminFiles = files(ADMIN_DIR).map((path) => relative(ADMIN_DIR, path).split(sep).join("/"));

    it.each(adminFiles.filter((path) => /(^|\/)(page|layout)\.tsx$/.test(path) && !NO_CHECK_NEEDED.has(path)))(
        "%s calls requireAdmin",
        (path) => {
            expect(readFileSync(join(ADMIN_DIR, path), "utf8")).toMatch(/await requireAdmin\(\)/);
        },
    );

    // A route handler can't use requireAdmin's notFound page, so it checks isAdminUser and 404s itself
    it.each(adminFiles.filter((path) => /(^|\/)route\.ts$/.test(path)))("%s checks isAdminUser", (path) => {
        expect(readFileSync(join(ADMIN_DIR, path), "utf8")).toMatch(/isAdminUser\(user\)/);
    });
});
