// @vitest-environment node
/**
 * RLS checks for the CMS tables (`sections`, `stat_items`, `people`, `files`, `cms_edits`) and the
 * `files` storage bucket (P2-25).
 *
 * Everyone can read what the public site shows (published sections and what's in them, and the file
 * list); only the admin can see drafts, read the edit history or change anything. Each test row is
 * made with the secret key and removed afterwards, so the seeded content is never touched.
 *
 * Skipped in normal runs. Run with `npm run test:db` against the local stack (`npx supabase start`).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adminClient, anonClient, isDbMode, nonAdminClient, secretClient, type DbClient } from "./helpers";

/** Section types are unique, so each test section gets its own, all starting with this. */
const SECTION_TYPE = "rls_test";
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * The write was refused: either an error (a grant or a policy's `with check`), or RLS filtered every
 * row out so nothing matched. Callers also re-read the row with the secret key to be sure.
 */
function expectRefused(result: { error: unknown; data: unknown[] | null }) {
    if (result.error) return;
    expect(result.data ?? []).toEqual([]);
}

describe.runIf(isDbMode)("CMS tables and the files bucket (local DB)", () => {
    let secret: DbClient;
    let anon: DbClient;
    let admin: DbClient;
    let nonAdmin: DbClient;
    let cleanupNonAdmin: () => Promise<void> = async () => {};

    const ids = { published: "", draft: "", publishedStat: "", draftStat: "", publishedPerson: "", draftPerson: "", file: "", edit: "" };
    const filePath = `rls-test/${crypto.randomUUID()}.png`;

    beforeAll(async () => {
        secret = secretClient();
        anon = anonClient();
        admin = await adminClient();
        const user = await nonAdminClient();
        nonAdmin = user.client;
        cleanupNonAdmin = user.cleanup;

        const sections = await secret
            .from("sections")
            .insert([
                { type: `${SECTION_TYPE}_published`, heading: "Published", is_published: true, sort_order: 9001 },
                { type: `${SECTION_TYPE}_draft`, heading: "Draft", is_published: false, sort_order: 9002 },
            ])
            .select("id, is_published")
            .throwOnError();
        ids.published = sections.data.find((row) => row.is_published)!.id;
        ids.draft = sections.data.find((row) => !row.is_published)!.id;

        const stats = await secret
            .from("stat_items")
            .insert([
                { section_id: ids.published, label: "Published stat", value: "1" },
                { section_id: ids.draft, label: "Draft stat", value: "2" },
            ])
            .select("id, section_id")
            .throwOnError();
        ids.publishedStat = stats.data.find((row) => row.section_id === ids.published)!.id;
        ids.draftStat = stats.data.find((row) => row.section_id === ids.draft)!.id;

        const people = await secret
            .from("people")
            .insert([
                { section_id: ids.published, name: "Published person" },
                { section_id: ids.draft, name: "Draft person" },
            ])
            .select("id, section_id")
            .throwOnError();
        ids.publishedPerson = people.data.find((row) => row.section_id === ids.published)!.id;
        ids.draftPerson = people.data.find((row) => row.section_id === ids.draft)!.id;

        const file = await secret
            .from("files")
            .insert({ name: "RLS test", file_ref: filePath, mime_type: "image/png" })
            .select("id")
            .single()
            .throwOnError();
        ids.file = file.data.id;

        const { data: adminUser } = await admin.auth.getUser();
        const edit = await secret
            .from("cms_edits")
            .insert({ user_id: adminUser.user!.id, table_name: "sections", row_id: ids.published, before: {}, after: {} })
            .select("id")
            .single()
            .throwOnError();
        ids.edit = edit.data.id;
    });

    afterAll(async () => {
        // people block their section's delete (stat items cascade), so they go first
        const sections = await secret.from("sections").select("id").like("type", `${SECTION_TYPE}%`);
        const sectionIds = (sections.data ?? []).map((row) => row.id);
        await secret.from("cms_edits").delete().in("row_id", sectionIds).throwOnError();
        await secret.from("people").delete().in("section_id", sectionIds).throwOnError();
        await secret.from("sections").delete().in("id", sectionIds).throwOnError();
        await secret.from("files").delete().eq("id", ids.file);
        await secret.storage.from("files").remove([filePath]);
        await cleanupNonAdmin();
    });

    /** Whether the row is still there, unchanged, read with the secret key. */
    const headingOf = async (id: string) => (await secret.from("sections").select("heading").eq("id", id).single()).data?.heading;

    describe.each([
        ["anon", () => anon],
        ["a logged-in non-admin", () => nonAdmin],
    ])("%s", (_label, client) => {
        it("reads published sections and what's in them, but no drafts", async () => {
            const sections = await client().from("sections").select("id").like("type", `${SECTION_TYPE}%`);
            const stats = await client().from("stat_items").select("id").in("section_id", [ids.published, ids.draft]);
            const people = await client().from("people").select("id").in("section_id", [ids.published, ids.draft]);

            expect(sections.data?.map((row) => row.id)).toEqual([ids.published]);
            expect(stats.data?.map((row) => row.id)).toEqual([ids.publishedStat]);
            expect(people.data?.map((row) => row.id)).toEqual([ids.publishedPerson]);
        });

        it("reads the file list, but not the edit history", async () => {
            const files = await client().from("files").select("id").eq("id", ids.file);
            const edits = await client().from("cms_edits").select("id").eq("id", ids.edit);

            expect(files.data?.map((row) => row.id)).toEqual([ids.file]);
            expectRefused(edits);
        });

        it("can't add, change or delete content", async () => {
            expectRefused(await client().from("sections").insert({ type: `${SECTION_TYPE}_sneaky`, heading: "Sneaky" }).select());
            expectRefused(await client().from("sections").update({ heading: "Changed" }).eq("id", ids.published).select());
            expectRefused(await client().from("sections").delete().eq("id", ids.published).select());
            expectRefused(await client().from("stat_items").insert({ section_id: ids.published, label: "x", value: "x" }).select());
            expectRefused(await client().from("stat_items").update({ value: "changed" }).eq("id", ids.publishedStat).select());
            expectRefused(await client().from("people").insert({ section_id: ids.published, name: "x" }).select());
            expectRefused(await client().from("people").delete().eq("id", ids.publishedPerson).select());
            expectRefused(await client().from("files").insert({ name: "x", file_ref: "rls-test/x.png", mime_type: "image/png" }).select());
            expectRefused(await client().from("files").update({ name: "changed" }).eq("id", ids.file).select());
            expectRefused(await client().from("files").delete().eq("id", ids.file).select());
            expectRefused(await client().from("cms_edits").insert({ table_name: "sections", row_id: ids.published, before: {}, after: {} }).select());
            expectRefused(await client().from("cms_edits").update({ reverted_at: new Date().toISOString() }).eq("id", ids.edit).select());

            expect(await headingOf(ids.published)).toBe("Published");
            const stat = await secret.from("stat_items").select("value").eq("id", ids.publishedStat).single();
            const person = await secret.from("people").select("id").eq("id", ids.publishedPerson);
            const file = await secret.from("files").select("name").eq("id", ids.file).single();
            const edit = await secret.from("cms_edits").select("reverted_at").eq("id", ids.edit).single();
            const sneaky = await secret.from("sections").select("id").eq("type", `${SECTION_TYPE}_sneaky`);
            expect([stat.data?.value, person.data?.length, file.data?.name, edit.data?.reverted_at, sneaky.data]).toEqual([
                "1",
                1,
                "RLS test",
                null,
                [],
            ]);
        });

        it("can't upload to or delete from the files bucket", async () => {
            const upload = await client().storage.from("files").upload(`rls-test/${crypto.randomUUID()}.png`, PNG_BYTES, { contentType: "image/png" });
            expect(upload.error).not.toBeNull();

            await secret.storage.from("files").upload(filePath, PNG_BYTES, { contentType: "image/png", upsert: true });
            await client().storage.from("files").remove([filePath]);
            const { data: listed } = await secret.storage.from("files").list("rls-test");
            expect(listed?.map((object) => `rls-test/${object.name}`)).toContain(filePath);
        });
    });

    describe("admin", () => {
        it("sees drafts and the edit history", async () => {
            const sections = await admin.from("sections").select("id").like("type", `${SECTION_TYPE}%`).order("sort_order");
            const edits = await admin.from("cms_edits").select("id").eq("id", ids.edit);
            expect(sections.data?.map((row) => row.id)).toEqual([ids.published, ids.draft]);
            expect(edits.data?.map((row) => row.id)).toEqual([ids.edit]);
        });

        it("can add, change and delete content", async () => {
            const added = await admin.from("sections").insert({ type: `${SECTION_TYPE}_admin`, heading: "Admin's", sort_order: 9003 }).select("id").single();
            expect(added.error).toBeNull();

            const changed = await admin.from("sections").update({ heading: "Admin's, changed" }).eq("id", added.data!.id).select("heading");
            expect(changed.data).toEqual([{ heading: "Admin's, changed" }]);

            const removed = await admin.from("sections").delete().eq("id", added.data!.id).select("id");
            expect(removed.data).toEqual([{ id: added.data!.id }]);
        });

        it("can't delete edit history (append-only)", async () => {
            expectRefused(await admin.from("cms_edits").delete().eq("id", ids.edit).select());
            const still = await secret.from("cms_edits").select("id").eq("id", ids.edit);
            expect(still.data).toHaveLength(1);
        });

        it("can upload to and delete from the files bucket", async () => {
            const path = `rls-test/${crypto.randomUUID()}.png`;
            const upload = await admin.storage.from("files").upload(path, PNG_BYTES, { contentType: "image/png" });
            expect(upload.error).toBeNull();

            const removed = await admin.storage.from("files").remove([path]);
            expect(removed.data?.map((object) => object.name)).toEqual([path]);
        });
    });
});
