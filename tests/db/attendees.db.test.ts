// @vitest-environment node
/**
 * The admin attendee list's query (`selectAttendees`) against the local DB: what the admin and
 * other users see, every filter, the escaped search, sorting and a page past the end.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack. **Deletes every
 * local registration** before and after, like `registrations.db.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DEFAULT_ATTENDEE_QUERY, type AttendeeQuery } from "../../src/lib/registration/attendees";
import { selectAttendees, selectAttendeesForExport } from "../../src/lib/registration/attendees.server";
import { ATTENDEE_EXPORT_COLUMNS } from "../../src/lib/registration/attendeeExport";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import { adminClient, anonClient, isDbMode, nonAdminClient, secretClient, type DbClient } from "./helpers";

const uniqueDedupeKey = () => crypto.randomUUID().replaceAll("-", "").repeat(2);

const args = (overrides: Partial<CreatePendingRegistrationArgs>): CreatePendingRegistrationArgs => ({
    p_membership_choice: "non_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Test Attendee",
    p_email: "test.attendee@example.com",
    p_dietary: ["vegan"],
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: uniqueDedupeKey(),
    p_livemode: false,
    ...overrides,
});

// Every seeded row is a test one (livemode = false), which the default view leaves out, so these read with them in
const query = (overrides: Partial<AttendeeQuery> = {}): AttendeeQuery => ({ ...DEFAULT_ATTENDEE_QUERY, includeTest: true, ...overrides });

describe.runIf(isDbMode)("attendee list (local DB)", () => {
    let secret: DbClient;
    let admin: DbClient;
    let nonAdmin: DbClient;
    let cleanupNonAdmin: () => Promise<void> = async () => {};

    const deleteAllRegistrations = () => secret.from("registrations").delete().not("id", "is", null);

    /** Creates a registration and moves it to `status` with the secret key (setup only). */
    const seed = async (overrides: Partial<CreatePendingRegistrationArgs>, status: "pending_payment" | "confirmed" | "awaiting_verification" | "abandoned") => {
        const { data, error } = await secret.rpc("create_pending_registration", args(overrides));
        if (error || !data?.[0]) throw new Error(`create_pending_registration failed: ${error?.message}`);
        const { registration_id: id, price_cents } = data[0];

        if (status === "abandoned") await secret.from("registrations").update({ status }).eq("id", id);
        if (status === "confirmed" || status === "awaiting_verification") {
            const { error: payError } = await secret
                .from("registrations")
                .update({ status, stripe_payment_intent_id: `pi_test_${id}`, amount_paid_cents: price_cents, paid_at: new Date().toISOString() })
                .eq("id", id);
            if (payError) throw new Error(payError.message);
        }
    };

    /** The names on one page, in order. */
    const names = async (client: DbClient, overrides: Partial<AttendeeQuery> = {}) => {
        const result = await selectAttendees(client, query(overrides));
        if (!result.ok) throw new Error("selectAttendees failed");
        return result.attendees.map((attendee) => attendee.name);
    };

    beforeAll(async () => {
        secret = secretClient();
        admin = await adminClient();
        const user = await nonAdminClient();
        nonAdmin = user.client;
        cleanupNonAdmin = user.cleanup;

        await deleteAllRegistrations();
        await seed({ p_full_name: "Alice Alpha, Jr", p_email: "alice@example.com" }, "confirmed");
        await seed(
            {
                p_full_name: "Bob O'Brien",
                p_email: "bob.obrien@example.org",
                p_membership_choice: "current_member",
                p_membership_name: "Bob O'Brien",
                p_membership_email: "bob.obrien@example.org",
                p_ticket_option: "conference_workshop",
            },
            "awaiting_verification",
        );
        await seed({ p_full_name: "Carol 50% Smith", p_email: "carol@example.com" }, "pending_payment");
        await seed({ p_full_name: "Dan Under_score", p_email: "dan@example.com" }, "abandoned");
    });

    afterAll(async () => {
        await deleteAllRegistrations();
        await cleanupNonAdmin();
    });

    it("shows the admin everyone who paid by default, newest first", async () => {
        const result = await selectAttendees(admin, query());
        expect(result).toMatchObject({ ok: true, total: 2 });
        expect(await names(admin)).toEqual(["Bob O'Brien", "Alice Alpha, Jr"]);
    });

    it("includes the unpaid ones on request", async () => {
        expect(await names(admin, { status: "all", sort: "full_name", direction: "asc" })).toEqual([
            "Alice Alpha, Jr",
            "Bob O'Brien",
            "Carol 50% Smith",
            "Dan Under_score",
        ]);
    });

    it("filters by status, ticket and member / non-member", async () => {
        expect(await names(admin, { status: "awaiting_verification" })).toEqual(["Bob O'Brien"]);
        expect(await names(admin, { status: "abandoned" })).toEqual(["Dan Under_score"]);
        expect(await names(admin, { ticketOption: "conference_workshop" })).toEqual(["Bob O'Brien"]);
        expect(await names(admin, { audience: "non_member", status: "all", sort: "full_name", direction: "asc" })).toEqual([
            "Alice Alpha, Jr",
            "Carol 50% Smith",
            "Dan Under_score",
        ]);
    });

    it("searches the name or the email, ignoring case", async () => {
        expect(await names(admin, { status: "all", search: "ALPHA" })).toEqual(["Alice Alpha, Jr"]);
        expect(await names(admin, { status: "all", search: "example.org" })).toEqual(["Bob O'Brien"]);
        expect(await names(admin, { status: "all", search: "o'brien" })).toEqual(["Bob O'Brien"]);
    });

    it("treats commas, %, _ and quotes in a search as plain text", async () => {
        expect(await names(admin, { status: "all", search: "alpha, jr" })).toEqual(["Alice Alpha, Jr"]);
        expect(await names(admin, { status: "all", search: "%" })).toEqual(["Carol 50% Smith"]);
        expect(await names(admin, { status: "all", search: "r_s" })).toEqual(["Dan Under_score"]);
        // Unescaped, "a_p" would match "Alpha"
        expect(await names(admin, { status: "all", search: "a_p" })).toEqual([]);
        expect(await names(admin, { status: "all", search: 'x") or (true' })).toEqual([]);
    });

    it("sorts by amount paid with the unpaid ones last", async () => {
        expect(await names(admin, { status: "all", sort: "amount_paid_cents", direction: "desc" })).toEqual([
            "Bob O'Brien",
            "Alice Alpha, Jr",
            expect.any(String),
            expect.any(String),
        ]);
    });

    it("returns an empty page with the real total past the end", async () => {
        expect(await selectAttendees(admin, query({ page: 5 }))).toEqual({ ok: true, attendees: [], total: 2 });
    });

    it("shows a logged-in non-admin no one (RLS)", async () => {
        expect(await selectAttendees(nonAdmin, query({ status: "all" }))).toEqual({ ok: true, attendees: [], total: 0 });
    });

    it("fails closed for anon, who can't read registrations at all", async () => {
        expect(await selectAttendees(anonClient(), query())).toEqual({ ok: false });
    });

    describe("the export (P2-24b)", () => {
        const exportedNames = async (client: DbClient, overrides: Partial<AttendeeQuery> = {}) => {
            const result = await selectAttendeesForExport(client, query(overrides));
            if (!result.ok) throw new Error("selectAttendeesForExport failed");
            return result.rows.map((row) => row.full_name);
        };

        it("uses the same filters and order as the list, across every page", async () => {
            expect(await exportedNames(admin)).toEqual(["Bob O'Brien", "Alice Alpha, Jr"]);
            expect(await exportedNames(admin, { page: 5 })).toEqual(["Bob O'Brien", "Alice Alpha, Jr"]);
            expect(await exportedNames(admin, { ticketOption: "conference_workshop" })).toEqual(["Bob O'Brien"]);
            expect(await exportedNames(admin, { status: "all", search: "%" })).toEqual(["Carol 50% Smith"]);
        });

        it("takes the Summary page's lists: the people coming, by name, with or without test registrations (P2-24d)", async () => {
            expect(await exportedNames(admin, { status: "coming", sort: "full_name", direction: "asc" })).toEqual(["Alice Alpha, Jr", "Bob O'Brien"]);
            // Every seeded row is a test one, and the default (real registrations only) leaves them out
            expect(await exportedNames(admin, { status: "coming", includeTest: false })).toEqual([]);
            expect(DEFAULT_ATTENDEE_QUERY.includeTest).toBe(false);
        });

        it("reads only the export columns, never private details", async () => {
            const result = await selectAttendeesForExport(admin, query());
            expect(result.ok && Object.keys(result.rows[0]).sort()).toEqual(ATTENDEE_EXPORT_COLUMNS.split(", ").sort());
        });

        it("gives a non-admin no one, and fails closed for anon", async () => {
            expect(await selectAttendeesForExport(nonAdmin, query({ status: "all" }))).toEqual({ ok: true, rows: [] });
            expect(await selectAttendeesForExport(anonClient(), query())).toEqual({ ok: false });
        });
    });

    it("counts the members awaiting a membership check (the navigation badge's query), real registrations only", async () => {
        const awaiting = (realOnly: boolean) => {
            const builder = admin.from("registrations").select("id", { count: "exact", head: true }).eq("status", "awaiting_verification");
            return realOnly ? builder.eq("livemode", true) : builder;
        };
        expect(await awaiting(false)).toMatchObject({ count: 1, error: null });
        // the one awaiting is a test registration, which the badge leaves out like the default list
        expect(await awaiting(true)).toMatchObject({ count: 0, error: null });
    });
});
