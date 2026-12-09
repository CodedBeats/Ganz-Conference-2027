// @vitest-environment node
/**
 * The admin Summary page's counts (`attendee_summary`, P2-24d) against the local DB: who counts,
 * the grouped and multi-select counts, the test toggle, deleted private details, and who may call it.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack. **Deletes every
 * local registration** before and after, like `registrations.db.test.ts`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DEFAULT_ATTENDEE_QUERY } from "../../src/lib/registration/attendees";
import { selectAttendees } from "../../src/lib/registration/attendees.server";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import type { RegistrationStatus } from "../../src/lib/registration/status";
import { SUMMARY_CATEGORIES } from "../../src/lib/registration/summary";
import { selectAttendeeSummary } from "../../src/lib/registration/summary.server";
import { adminClient, anonClient, isDbMode, nonAdminClient, PERMISSION_DENIED, secretClient, type DbClient } from "./helpers";

const uniqueDedupeKey = () => crypto.randomUUID().replaceAll("-", "").repeat(2);

const args = (overrides: Partial<CreatePendingRegistrationArgs>): CreatePendingRegistrationArgs => ({
    p_membership_choice: "non_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Test Attendee",
    p_email: `attendee-${crypto.randomUUID()}@example.com`,
    p_dietary: ["none"],
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: uniqueDedupeKey(),
    p_livemode: false,
    ...overrides,
});

const member = (choice: "current_member" | "joining_member"): Partial<CreatePendingRegistrationArgs> => ({
    p_membership_choice: choice,
    p_membership_name: "Member Person",
    p_membership_email: "member.person@example.com",
});

/** `category/value` → attendees, with `null` values written as `-`. */
type Counts = Record<string, number>;

describe.runIf(isDbMode)("attendee summary (local DB)", () => {
    let secret: DbClient;
    let admin: DbClient;

    const deleteAllRegistrations = () => secret.from("registrations").delete().not("id", "is", null);

    /** Creates a registration and moves it to `status` with the secret key (setup only). */
    const seed = async (overrides: Partial<CreatePendingRegistrationArgs>, status: RegistrationStatus): Promise<string> => {
        const { data, error } = await secret.rpc("create_pending_registration", args(overrides));
        if (error || !data?.[0]) throw new Error(`create_pending_registration failed: ${error?.message}`);
        const { registration_id: id, price_cents } = data[0];
        const now = new Date().toISOString();
        const paid = { stripe_payment_intent_id: `pi_test_${id}`, amount_paid_cents: price_cents, paid_at: now };

        const changes = {
            pending_payment: null,
            abandoned: { status },
            confirmed: { status, ...paid },
            awaiting_verification: { status, ...paid },
            approved: { status, ...paid, membership_decided_at: now, membership_decided_by: crypto.randomUUID() },
            rejected: { status, ...paid, membership_decided_at: now, membership_decided_by: crypto.randomUUID() },
            refunded: { status, ...paid, refunded_amount_cents: price_cents, refunded_at: now },
            cancelled: { status, ...paid, cancelled_at: now },
        }[status];
        if (changes) {
            const { error: updateError } = await secret.from("registrations").update(changes).eq("id", id);
            if (updateError) throw new Error(updateError.message);
        }
        return id;
    };

    const counts = async (client: DbClient, includeTest: boolean): Promise<Counts> => {
        const { data, error } = await client.rpc("attendee_summary", { p_include_test: includeTest });
        if (error) throw new Error(error.message);
        return Object.fromEntries(data.map((row) => [`${row.category}/${row.value ?? "-"}`, row.attendees]));
    };

    beforeAll(async () => {
        secret = secretClient();
        admin = await adminClient();
        await deleteAllRegistrations();

        // Coming
        await seed(
            { p_heard_about: "social_media", p_connection_to_gestalt: "gestalt_student", p_dietary: ["vegan", "gluten_free"], p_pronouns: "they/them" },
            "confirmed",
        );
        // Typed rather than picked: still counts as she/her
        await seed(
            { ...member("current_member"), p_ticket_option: "conference_workshop", p_heard_about: "colleague_friend", p_pronouns: "She / Her" },
            "awaiting_verification",
        );
        await seed(
            {
                ...member("joining_member"),
                p_livemode: true,
                p_heard_about: "social_media",
                p_connection_to_gestalt: "gestalt_practitioner",
                p_dietary: ["vegetarian", "other"],
                p_dietary_details: "No tree nuts",
                p_access_requirements: "Step-free access",
                p_pronouns: "xe/xem",
            },
            "approved",
        );
        const deletedDetails = await seed({ p_ticket_option: "conference_workshop" }, "confirmed");
        // Deleted after the conference: the whole private row goes
        const { error } = await secret.from("registration_private_details").delete().eq("registration_id", deletedDetails);
        if (error) throw new Error(error.message);

        // Not coming
        await seed({ p_heard_about: "ganz_newsletter" }, "refunded");
        await seed({ p_heard_about: "ganz_newsletter" }, "cancelled");
        await seed({ ...member("current_member"), p_heard_about: "ganz_newsletter" }, "rejected");
        await seed({ p_heard_about: "ganz_newsletter" }, "pending_payment");
        await seed({ p_heard_about: "ganz_newsletter" }, "abandoned");
    });

    afterAll(async () => {
        await deleteAllRegistrations();
    });

    it("counts each answer among the people coming, with null for no answer", async () => {
        const all = await counts(admin, true);
        expect(all).toMatchObject({
            "ticket_option/conference_only": 2,
            "ticket_option/conference_workshop": 2,
            "membership_choice/current_member": 1,
            "membership_choice/joining_member": 1,
            "membership_choice/non_member": 2,
            "heard_about/social_media": 2,
            "heard_about/colleague_friend": 1,
            "heard_about/-": 1,
            "connection_to_gestalt/gestalt_student": 1,
            "connection_to_gestalt/gestalt_practitioner": 1,
            "connection_to_gestalt/-": 2,
        });
        const tiers = Object.entries(all).filter(([key]) => key.startsWith("tier/"));
        expect(tiers.reduce((sum, [, count]) => sum + count, 0)).toBe(4);
    });

    it("leaves out unpaid, refunded, rejected and cancelled registrations", async () => {
        const all = await counts(admin, true);
        expect(all).not.toHaveProperty("heard_about/ganz_newsletter");
    });

    it("agrees with the list's coming filter (COMING_STATUSES)", async () => {
        const result = await selectAttendees(admin, { ...DEFAULT_ATTENDEE_QUERY, status: "coming", includeTest: true });
        expect(result).toMatchObject({ ok: true, total: 4 });
    });

    it("counts every dietary pick, and a deleted private row as no answer", async () => {
        const dietary = Object.fromEntries(Object.entries(await counts(admin, true)).filter(([key]) => key.startsWith("dietary/")));
        expect(dietary).toEqual({
            "dietary/vegan": 1,
            "dietary/gluten_free": 1,
            "dietary/none": 1,
            "dietary/vegetarian": 1,
            "dietary/other": 1,
            "dietary/-": 1,
        });
    });

    it("sorts the pronouns into the form's choices, typed ones as other", async () => {
        const pronouns = Object.fromEntries(Object.entries(await counts(admin, true)).filter(([key]) => key.startsWith("pronouns/")));
        expect(pronouns).toEqual({ "pronouns/they/them": 1, "pronouns/she/her": 1, "pronouns/other": 1, "pronouns/-": 1 });
    });

    it("returns only the known categories and enum values, never the free text", async () => {
        const { data } = await admin.rpc("attendee_summary", { p_include_test: true });
        expect(new Set(data?.map((row) => row.category))).toEqual(new Set(SUMMARY_CATEGORIES));
        expect(JSON.stringify(data)).not.toMatch(/tree nuts|Step-free|xe\/xem/);
    });

    it("leaves test registrations out when asked", async () => {
        expect(await counts(admin, false)).toEqual({
            "ticket_option/conference_only": 1,
            "tier/early_bird": 1,
            "membership_choice/joining_member": 1,
            "heard_about/social_media": 1,
            "connection_to_gestalt/gestalt_practitioner": 1,
            "pronouns/other": 1,
            "dietary/vegetarian": 1,
            "dietary/other": 1,
        });
    });

    it("includes test registrations by default", async () => {
        const { data, error } = await admin.rpc("attendee_summary");
        expect(error).toBeNull();
        expect(data?.find((row) => row.category === "ticket_option" && row.value === "conference_only")?.attendees).toBe(2);
    });

    it("gives the page its total through selectAttendeeSummary", async () => {
        expect(await selectAttendeeSummary(admin, true)).toMatchObject({ ok: true, summary: { total: 4 } });
        expect(await selectAttendeeSummary(admin, false)).toMatchObject({ ok: true, summary: { total: 1 } });
    });

    it("refuses anon (no grant) and a signed-in non-admin (not_admin)", async () => {
        expect((await anonClient().rpc("attendee_summary", { p_include_test: true })).error?.code).toBe(PERMISSION_DENIED);

        const { client, cleanup } = await nonAdminClient();
        try {
            expect((await client.rpc("attendee_summary", { p_include_test: true })).error).toMatchObject({ code: PERMISSION_DENIED, message: "not_admin" });
            vi.spyOn(console, "error").mockImplementation(() => {});
            expect(await selectAttendeeSummary(client, true)).toEqual({ ok: false });
        } finally {
            vi.restoreAllMocks();
            await cleanup();
        }
    });
});
