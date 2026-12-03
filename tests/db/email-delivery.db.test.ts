// @vitest-environment node
/**
 * Sending registration emails (P2-19) against the local database: what gets logged in `email_log`,
 * that each automatic email goes out once, the quick retries, and the retry paths.
 *
 * Resend is replaced by a fake `send`, so nothing leaves the machine. Skipped in normal runs. Run
 * with `npm run test:db`. Creates its own registrations and deletes them afterwards (their emails
 * go with them).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { EmailSendError, type EmailConfig, type EmailMessage } from "../../src/lib/email";
import {
    deliverDifferenceReceipt,
    deliverEmails,
    deliverStatusEmails,
    resendEmails,
    retryEmail,
    retryUnsentEmails,
    type DeliveryDeps,
} from "../../src/lib/registration/emailDelivery.server";
import { automaticEmailKey, EMAIL_MAX_ATTEMPTS, EMAIL_SEND_TRIES } from "../../src/lib/registration/emails";
import type { CreatePendingRegistrationArgs } from "../../src/lib/registration/model";
import { isDbMode, secretClient, type DbClient } from "./helpers";

const CONFIG: EmailConfig = {
    tier: "main",
    apiKey: "re_test_not_used",
    from: "GANZ Conference 2027 <registration@example.com>",
    replyTo: "replies@example.com",
    adminAlertEmails: ["michelle@example.com", "zoe@example.com"],
};

const args = (overrides: Partial<CreatePendingRegistrationArgs> = {}): CreatePendingRegistrationArgs => ({
    p_membership_choice: "non_member",
    p_ticket_option: "conference_only",
    p_quoted_tier: "early_bird",
    p_full_name: "Email Test Person",
    p_email: "email.test@example.com",
    p_dietary: ["vegan"],
    p_access_requirements: "PRIVATE-ACCESS-ANSWER",
    p_policy_version: "test-v1",
    p_policy_text_sha256: "0".repeat(64),
    p_dedupe_key: crypto.randomUUID().replaceAll("-", "").repeat(2),
    p_livemode: false,
    ...overrides,
});

describe.runIf(isDbMode)("email delivery (local DB)", () => {
    let secret: DbClient;
    let registrationId: string;
    const created: string[] = [];
    let send: ReturnType<typeof vi.fn<(message: EmailMessage, config?: EmailConfig) => Promise<{ id: string }>>>;
    let sleep: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>;

    const deps = (overrides: Partial<DeliveryDeps> = {}): DeliveryDeps => ({
        client: secret,
        config: CONFIG,
        origin: "https://ganz.example",
        send,
        sleep,
        now: () => new Date(),
        ...overrides,
    });

    const logRows = async (id = registrationId) => {
        const { data, error } = await secret
            .from("email_log")
            .select("id, template, trigger, idempotency_key, to_address, status, attempts, last_error, resend_message_id, sent_at, difference_payment_id")
            .eq("registration_id", id)
            .order("created_at");
        if (error) throw new Error(error.message);
        return data;
    };

    beforeAll(() => {
        secret = secretClient();
    });

    beforeEach(async () => {
        send = vi.fn(async () => ({ id: `email_${crypto.randomUUID()}` }));
        sleep = vi.fn(async () => {});
        vi.spyOn(console, "log").mockImplementation(() => {});
        vi.spyOn(console, "warn").mockImplementation(() => {});
        vi.spyOn(console, "error").mockImplementation(() => {});

        const { data, error } = await secret.rpc("create_pending_registration", args());
        if (error || !data[0]) throw new Error(`couldn't create a registration: ${error?.message}`);
        registrationId = data[0].registration_id;
        created.push(registrationId);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    afterAll(async () => {
        await secret.from("registrations").delete().in("id", created);
    });

    it("logs and sends each automatic email, with the row id as Resend's idempotency key", async () => {
        await deliverStatusEmails(registrationId, ["non_member_confirmation", "admin_new_registration_alert"], deps());

        const rows = await logRows();
        expect(rows).toHaveLength(2);
        expect(rows.map((row) => row.template)).toEqual(["non_member_confirmation", "admin_new_registration_alert"]);
        for (const row of rows) {
            expect(row).toMatchObject({ trigger: "automatic", status: "sent", attempts: 1, last_error: null });
            expect(row.sent_at).not.toBeNull();
            expect(row.resend_message_id).toMatch(/^email_/);
            expect(row.idempotency_key).toBe(automaticEmailKey(row.template, registrationId));
        }
        expect(rows[0].to_address).toBe("email.test@example.com");
        expect(rows[1].to_address).toBe("michelle@example.com, zoe@example.com");

        const [attendeeMessage] = send.mock.calls[0];
        expect(attendeeMessage).toMatchObject({ to: ["email.test@example.com"], idempotencyKey: rows[0].id });
        expect(attendeeMessage.subject).toBe("[TEST] Your GANZ Conference 2027 registration is confirmed");
        // never the private answers
        expect(`${attendeeMessage.html} ${attendeeMessage.text}`).not.toMatch(/PRIVATE-ACCESS-ANSWER|vegan/i);
        expect(send.mock.calls[1][0].to).toEqual(["michelle@example.com", "zoe@example.com"]);
    });

    it("never sends the same automatic email twice", async () => {
        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());
        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());

        expect(send).toHaveBeenCalledTimes(1);
        expect(await logRows()).toHaveLength(1);
    });

    it("skips GANZ's alert, without logging it, when no alert inbox is set", async () => {
        await deliverStatusEmails(registrationId, ["admin_new_registration_alert"], deps({ config: { ...CONFIG, adminAlertEmails: [] } }));
        expect(send).not.toHaveBeenCalled();
        expect(await logRows()).toEqual([]);
    });

    it("retries a passing error quickly, then records the send", async () => {
        send.mockRejectedValueOnce(new EmailSendError("down", 503, null)).mockRejectedValueOnce(new EmailSendError("offline", 0, null));

        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());

        expect(send).toHaveBeenCalledTimes(3);
        expect(sleep).toHaveBeenCalledTimes(2);
        expect(await logRows()).toEqual([expect.objectContaining({ status: "sent", attempts: 3, last_error: null })]);
    });

    it("gives up straight away on an error that won't clear, keeping only Resend's status and code", async () => {
        send.mockRejectedValue(new EmailSendError("The email.test@example.com address is invalid", 422, "validation_error"));

        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());

        expect(send).toHaveBeenCalledTimes(1);
        const [row] = await logRows();
        expect(row).toMatchObject({ status: "failed", attempts: 1, last_error: "HTTP 422 validation_error", sent_at: null });
    });

    it("stops after its quick tries when Resend stays down", async () => {
        send.mockRejectedValue(new EmailSendError("down", 500, null));
        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());

        expect(send).toHaveBeenCalledTimes(EMAIL_SEND_TRIES);
        expect(await logRows()).toEqual([expect.objectContaining({ status: "failed", attempts: EMAIL_SEND_TRIES, last_error: "HTTP 500" })]);
    });

    it("logs the email as failed when email isn't configured, so it's retried later", async () => {
        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps({ config: null }));
        expect(send).not.toHaveBeenCalled();
        expect(await logRows()).toEqual([expect.objectContaining({ status: "failed", last_error: "not_configured" })]);
    });

    it("sends a failed email when an admin retries it, to the attendee's current address", async () => {
        send.mockRejectedValueOnce(new EmailSendError("bad", 422, "validation_error"));
        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());
        const [failed] = await logRows();

        await secret.from("registrations").update({ email: "fixed.address@example.com" }).eq("id", registrationId);
        expect(await retryEmail(failed.id, deps())).toEqual({ ok: true, status: "sent" });

        expect(await logRows()).toEqual([expect.objectContaining({ status: "sent", attempts: 2, to_address: "fixed.address@example.com" })]);
        expect(send.mock.calls[1][0].to).toEqual(["fixed.address@example.com"]);
    });

    it("doesn't send an email again when a retry finds it already sent", async () => {
        await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());
        const [sent] = await logRows();
        expect(await retryEmail(sent.id, deps())).toEqual({ ok: true, status: "sent" });
        expect(send).toHaveBeenCalledTimes(1);
        expect(await retryEmail(crypto.randomUUID(), deps())).toEqual({ ok: false, reason: "not_found" });
    });

    it("has the daily retry pick up failed emails left alone for a while, but not ones out of attempts", async () => {
        send.mockRejectedValue(new EmailSendError("down", 500, null));
        await deliverStatusEmails(registrationId, ["non_member_confirmation", "member_payment_received"], deps());
        const [first, second] = await logRows();
        await secret.from("email_log").update({ attempts: EMAIL_MAX_ATTEMPTS }).eq("id", second.id);

        send.mockResolvedValue({ id: "email_retried" });
        // Not yet: they were only just tried
        expect(await retryUnsentEmails(50, deps())).toMatchObject({ sent: 0 });

        const later = () => new Date(Date.now() + 60 * 60_000);
        const result = await retryUnsentEmails(50, deps({ now: later }));
        expect(result.sent).toBeGreaterThanOrEqual(1);

        const rows = await logRows();
        expect(rows.find((row) => row.id === first.id)).toMatchObject({ status: "sent", resend_message_id: "email_retried" });
        expect(rows.find((row) => row.id === second.id)).toMatchObject({ status: "failed" });
    });

    it("doesn't send 'refund processed' for a rejected membership (the rejection email covered it)", async () => {
        await secret.from("registration_audit_log").insert({
            registration_id: registrationId,
            actor: "system",
            action: "membership_rejected",
            reason: "No membership found under this name.",
        });

        await deliverStatusEmails(registrationId, ["membership_not_verified"], deps());
        await deliverStatusEmails(registrationId, ["refund_processed"], deps());

        expect((await logRows()).map((row) => row.template)).toEqual(["membership_not_verified"]);
        // GANZ's note goes in the rejection email
        expect(send.mock.calls[0][0].text).toContain("No membership found under this name.");
    });

    describe("GANZ's tax receipt (P2-19b)", () => {
        const markPaid = async (amountCents: number) => {
            const { error } = await secret
                .from("registrations")
                .update({
                    status: "confirmed",
                    amount_paid_cents: amountCents,
                    paid_at: "2027-01-12T03:30:00Z",
                    stripe_payment_intent_id: `pi_test_${crypto.randomUUID().slice(0, 8)}`,
                    stripe_checkout_session_id: `cs_test_${crypto.randomUUID()}`,
                })
                .eq("id", registrationId);
            if (error) throw new Error(error.message);
        };

        it("sends the registration's receipt once it's paid, for what was paid", async () => {
            await markPaid(63500);
            await deliverStatusEmails(registrationId, ["payment_receipt"], deps());

            expect(await logRows()).toEqual([
                expect.objectContaining({ template: "payment_receipt", status: "sent", idempotency_key: automaticEmailKey("payment_receipt", registrationId) }),
            ]);
            const [message] = send.mock.calls[0];
            expect(message.subject).toMatch(/^\[TEST\] Your GANZ tax receipt GANZ27-[0-9A-F]{8}$/);
            expect(message.text).toContain("Total: $635.00 AUD");
        });

        it("doesn't send a receipt before the registration is paid", async () => {
            await deliverStatusEmails(registrationId, ["payment_receipt"], deps());
            expect(send).not.toHaveBeenCalled();
            expect(await logRows()).toEqual([]);
        });

        it("sends a separate receipt for a paid difference, for the difference only", async () => {
            await markPaid(78500);
            const sessionId = `cs_test_${crypto.randomUUID()}`;
            const { data: link, error } = await secret
                .from("membership_difference_payments")
                .insert({
                    registration_id: registrationId,
                    checkout_session_id: sessionId,
                    checkout_url: "https://checkout.stripe.com/c/pay/cs_test_paid",
                    amount_cents: 15000,
                    full_price_cents: 78500,
                    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
                    livemode: false,
                    status: "paid",
                    payment_intent_id: `pi_test_${crypto.randomUUID().slice(0, 8)}`,
                    paid_at: "2027-01-14T01:00:00Z",
                    created_by: crypto.randomUUID(),
                })
                .select("id")
                .single();
            if (error) throw new Error(error.message);

            await deliverStatusEmails(registrationId, ["payment_receipt"], deps());
            await deliverDifferenceReceipt(registrationId, sessionId, deps());
            await deliverDifferenceReceipt(registrationId, sessionId, deps());

            expect(send).toHaveBeenCalledTimes(2);
            expect(send.mock.calls[0][0].text).toContain("Total: $635.00 AUD");
            expect(send.mock.calls[1][0].text).toContain("Total: $150.00 AUD");
            expect(send.mock.calls[1][0].subject).toMatch(/-D$/);
            expect((await logRows()).map((row) => row.difference_payment_id)).toEqual([null, link.id]);
        });
    });

    describe("resending (P2-24)", () => {
        const ADMIN_ID = "11111111-1111-4111-8111-111111111111";

        it("sends a status email again as a new manual send, every time it's asked", async () => {
            await deliverStatusEmails(registrationId, ["non_member_confirmation"], deps());
            expect(await resendEmails(registrationId, ["non_member_confirmation"], ADMIN_ID, deps())).toEqual(["sent"]);
            expect(await resendEmails(registrationId, ["non_member_confirmation"], ADMIN_ID, deps())).toEqual(["sent"]);

            const rows = await logRows();
            expect(rows.map((row) => row.trigger)).toEqual(["automatic", "manual", "manual"]);
            expect(new Set(rows.map((row) => row.idempotency_key)).size).toBe(3);
            const { data } = await secret.from("email_log").select("requested_by").eq("registration_id", registrationId).eq("trigger", "manual");
            expect(data?.map((row) => row.requested_by)).toEqual([ADMIN_ID, ADMIN_ID]);
            expect(send).toHaveBeenCalledTimes(3);
        });

        it("resends every receipt: the registration's and one per paid difference", async () => {
            await secret
                .from("registrations")
                .update({
                    status: "confirmed",
                    amount_paid_cents: 78500,
                    paid_at: "2027-01-12T03:30:00Z",
                    stripe_payment_intent_id: `pi_test_${crypto.randomUUID().slice(0, 8)}`,
                    stripe_checkout_session_id: `cs_test_${crypto.randomUUID()}`,
                })
                .eq("id", registrationId);
            await secret.from("membership_difference_payments").insert({
                registration_id: registrationId,
                checkout_session_id: `cs_test_${crypto.randomUUID()}`,
                checkout_url: "https://checkout.stripe.com/c/pay/cs_test_paid",
                amount_cents: 15000,
                full_price_cents: 78500,
                expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
                livemode: false,
                status: "paid",
                payment_intent_id: `pi_test_${crypto.randomUUID().slice(0, 8)}`,
                paid_at: "2027-01-14T01:00:00Z",
                created_by: crypto.randomUUID(),
            });

            expect(await resendEmails(registrationId, ["payment_receipt"], ADMIN_ID, deps())).toEqual(["sent", "sent"]);
            expect(send.mock.calls.map(([message]) => message.text.match(/Total: (\S+) AUD/)?.[1])).toEqual(["$635.00", "$150.00"]);
        });

        it("skips a receipt for a registration that hasn't been paid", async () => {
            expect(await resendEmails(registrationId, ["payment_receipt"], ADMIN_ID, deps())).toEqual(["skipped"]);
            expect(send).not.toHaveBeenCalled();
        });
    });

    describe("the difference link email (P2-23b)", () => {
        const insertLink = async (status: "open" | "expired" = "open") => {
            const { data, error } = await secret
                .from("membership_difference_payments")
                .insert({
                    registration_id: registrationId,
                    checkout_session_id: `cs_test_${crypto.randomUUID()}`,
                    checkout_url: "https://checkout.stripe.com/c/pay/cs_test_link",
                    amount_cents: 15000,
                    full_price_cents: 63500,
                    expires_at: new Date(Date.now() + 23 * 60 * 60_000).toISOString(),
                    livemode: false,
                    status,
                    created_by: crypto.randomUUID(),
                })
                .select("id")
                .single();
            if (error) throw new Error(error.message);
            return data.id;
        };

        const request = (linkId: string) => ({
            registrationId,
            template: "membership_difference_requested" as const,
            trigger: "automatic" as const,
            idempotencyKey: automaticEmailKey("membership_difference_requested", registrationId, linkId),
            differencePaymentId: linkId,
        });

        it("sends one email per link, with the link in it", async () => {
            const linkId = await insertLink();
            await deliverEmails([request(linkId)], deps());
            await deliverEmails([request(linkId)], deps());

            expect(send).toHaveBeenCalledTimes(1);
            expect(send.mock.calls[0][0].html).toContain("https://checkout.stripe.com/c/pay/cs_test_link");
            expect(await logRows()).toEqual([expect.objectContaining({ status: "sent", difference_payment_id: linkId })]);
        });

        it("doesn't send a link that has closed, and a retry gives it up for good", async () => {
            const linkId = await insertLink();
            send.mockRejectedValueOnce(new EmailSendError("bad", 422, null));
            await deliverEmails([request(linkId)], deps());

            await secret.from("membership_difference_payments").update({ status: "expired" }).eq("id", linkId);
            expect(await retryEmail((await logRows())[0].id, deps())).toEqual({ ok: true, status: "failed" });

            expect(send).toHaveBeenCalledTimes(1);
            expect(await logRows()).toEqual([
                expect.objectContaining({ status: "failed", attempts: EMAIL_MAX_ATTEMPTS, last_error: "not sent: the difference link is no longer open" }),
            ]);
        });
    });
});
