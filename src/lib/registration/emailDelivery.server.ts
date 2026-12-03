import "server-only";

/**
 * Sends registration emails and records every attempt in `email_log` (P2-19).
 *
 * @remarks
 * The flow for each email:
 * 1. Load what the template needs and render it. Some emails are skipped here instead (see
 *    {@link planStatusEmails}).
 * 2. Insert the `email_log` row as `queued` under its idempotency key. If the key is already there,
 *    the email has been handled before, so nothing more happens (a replayed webhook, a double click).
 * 3. Send it, up to {@link EMAIL_SEND_TRIES} times a few seconds apart for errors that might clear
 *    up. Each try first claims the row by bumping `attempts` from the value it read, so two senders
 *    (say the daily retry and an admin's Retry) can't both send. Resend also gets the idempotency
 *    key, so a send that timed out but went through isn't sent again.
 * 4. Record `sent` (with Resend's id) or `failed` (with Resend's error code and status only).
 *
 * Nothing here throws: a failed email must never fail the webhook or the admin action that asked
 * for it. Failures are logged without addresses and retried by {@link retryUnsentEmails} (daily
 * cron) or {@link retryEmail} (the attendee page's Retry button).
 *
 * Uses the secret-key client: authenticated users (admins included) can't write `email_log`.
 *
 * @module
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { EmailSendError, getEmailConfig, sendEmail, type EmailConfig } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { siteOrigin } from "./checkout";
import {
    automaticEmailKey,
    EMAIL_MAX_ATTEMPTS,
    EMAIL_RECIPIENT,
    EMAIL_RETRY_AFTER_MINUTES,
    EMAIL_SEND_TRIES,
    manualEmailKey,
    type EmailStatus,
    type EmailTemplate,
    type EmailTrigger,
} from "./emails";
import { EMAIL_REGISTRATION_COLUMNS, renderEmail, toEmailRegistration, type EmailContent } from "./emailTemplates/templates";
import type { RenderedEmail } from "./emailTemplates/layout";
import { toCents } from "./money";
import {
    RECEIPT_LINK_COLUMNS,
    RECEIPT_REGISTRATION_COLUMNS,
    toDifferenceReceipt,
    toRegistrationReceipt,
    type ReceiptPayment,
} from "./receipt";

type Client = SupabaseClient<Database>;

/** What delivery runs with. Tests pass their own; everything else uses {@link defaultDeps}. */
export interface DeliveryDeps {
    client: Client | null;
    /** `null` when the environment's email settings are missing (each send then fails, and is retried later). */
    config: EmailConfig | null;
    origin: string;
    send: typeof sendEmail;
    sleep: (ms: number) => Promise<void>;
    now: () => Date;
}

/** Pauses before the second and third tries. */
const RETRY_DELAYS_MS = [1_000, 3_000] as const;

function defaultDeps(): DeliveryDeps {
    let config: EmailConfig | null = null;
    try {
        config = getEmailConfig();
    } catch (error) {
        console.error(`[email] not configured: ${error instanceof Error ? error.message : String(error)}`);
    }
    return {
        client: createAdminClient(),
        config,
        origin: siteOrigin(process.env),
        send: sendEmail,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        now: () => new Date(),
    };
}

/** One email to send. */
export interface EmailRequest {
    registrationId: string;
    template: EmailTemplate;
    trigger: EmailTrigger;
    idempotencyKey: string;
    /** The admin who asked for a manual send; required when `trigger` is `manual`. */
    requestedBy?: string | null;
    /** The difference link the email is about (`membership_difference_requested`). */
    differencePaymentId?: string | null;
}

/** The parts of an `email_log` row delivery works with. */
interface LoggedEmail {
    id: string;
    registration_id: string;
    template: EmailTemplate;
    difference_payment_id: string | null;
    attempts: number;
    status: EmailStatus;
}

const LOGGED_EMAIL_COLUMNS = "id, registration_id, template, difference_payment_id, attempts, status";

/** Only the parts of a database error that can't carry row values. */
const describeDbError = (error: { code?: string; message: string }) => `${error.code ?? "no code"}: ${error.message}`;

// Preparing ----------------------------------------------------------------------------------------

type Prepared =
    | { kind: "ready"; to: string[]; email: RenderedEmail }
    /** Shouldn't be sent at all, e.g. no admin inbox is set. Nothing is logged. */
    | { kind: "skip"; reason: string }
    /** Can't be sent any more, e.g. its difference link has closed. Logged as failed for good. */
    | { kind: "obsolete"; reason: string }
    | { kind: "error"; reason: string };

/**
 * Loads what an email needs and renders it.
 *
 * @remarks
 * Re-run on every retry, so a retry goes to the attendee's current email address and shows the
 * current amounts.
 */
async function prepare(
    deps: DeliveryDeps,
    client: Client,
    email: Pick<LoggedEmail, "registration_id" | "template" | "difference_payment_id">,
): Promise<Prepared> {
    const { data: row, error } = await client
        .from("registrations")
        .select(EMAIL_REGISTRATION_COLUMNS)
        .eq("id", email.registration_id)
        .maybeSingle();
    if (error) return { kind: "error", reason: `couldn't load the registration (${describeDbError(error)})` };
    if (!row) return { kind: "obsolete", reason: "the registration no longer exists" };

    const registration = toEmailRegistration(row);
    const recipients = EMAIL_RECIPIENT[email.template] === "admin" ? (deps.config?.adminAlertEmails ?? []) : [registration.email];
    if (recipients.length === 0) return { kind: "skip", reason: "ADMIN_ALERT_EMAIL isn't set" };

    let content: EmailContent;
    switch (email.template) {
        case "membership_difference_requested": {
            if (!email.difference_payment_id) return { kind: "obsolete", reason: "no difference link given" };
            const link = await client
                .from("membership_difference_payments")
                .select("checkout_url, expires_at, amount_cents, full_price_cents, status")
                .eq("id", email.difference_payment_id)
                .maybeSingle();
            if (link.error) return { kind: "error", reason: `couldn't load the difference link (${describeDbError(link.error)})` };
            if (!link.data || link.data.status !== "open") return { kind: "obsolete", reason: "the difference link is no longer open" };
            content = {
                template: email.template,
                registration,
                link: {
                    url: link.data.checkout_url,
                    expiresAt: link.data.expires_at,
                    amount: toCents(link.data.amount_cents),
                    fullPrice: toCents(link.data.full_price_cents),
                },
            };
            break;
        }
        case "membership_not_verified": {
            const audit = await client
                .from("registration_audit_log")
                .select("reason")
                .eq("registration_id", email.registration_id)
                .eq("action", "membership_rejected")
                .order("created_at", { ascending: false })
                .limit(1)
                .maybeSingle();
            if (audit.error) return { kind: "error", reason: `couldn't load the rejection (${describeDbError(audit.error)})` };
            content = { template: email.template, registration, reason: audit.data?.reason ?? null };
            break;
        }
        case "payment_receipt": {
            const receipt = await loadReceipt(client, email.registration_id, email.difference_payment_id);
            if (receipt.kind !== "ready") return receipt;
            content = { template: email.template, registration, receipt: receipt.receipt };
            break;
        }
        default:
            content = { template: email.template, registration };
    }

    return { kind: "ready", to: recipients, email: renderEmail(content, deps.origin) };
}

/**
 * The payment a receipt is for: a paid difference link when the email names one, otherwise the
 * registration payment (worked back from the total paid, see `receipt.ts`).
 */
async function loadReceipt(
    client: Client,
    registrationId: string,
    differencePaymentId: string | null,
): Promise<{ kind: "ready"; receipt: ReceiptPayment } | Extract<Prepared, { kind: "obsolete" | "error" }>> {
    const [registration, links] = await Promise.all([
        client.from("registrations").select(RECEIPT_REGISTRATION_COLUMNS).eq("id", registrationId).maybeSingle(),
        client.from("membership_difference_payments").select(RECEIPT_LINK_COLUMNS).eq("registration_id", registrationId),
    ]);
    const error = registration.error ?? links.error;
    if (error) return { kind: "error", reason: `couldn't load the payment (${describeDbError(error)})` };
    if (!registration.data) return { kind: "obsolete", reason: "the registration no longer exists" };
    const differenceLinks = links.data ?? [];

    if (differencePaymentId) {
        const link = differenceLinks.find((candidate) => candidate.id === differencePaymentId);
        const receipt = link ? toDifferenceReceipt(registration.data, link) : null;
        return receipt ? { kind: "ready", receipt } : { kind: "obsolete", reason: "the difference hasn't been paid" };
    }

    const receipt = toRegistrationReceipt(registration.data, differenceLinks);
    return receipt ? { kind: "ready", receipt } : { kind: "obsolete", reason: "the registration hasn't been paid" };
}

// Sending ------------------------------------------------------------------------------------------

/** Whether trying again in a moment might work: network trouble, rate limits, Resend having a bad day. */
function isRetryable(error: unknown): boolean {
    if (!(error instanceof EmailSendError)) return false;
    return error.status === 0 || error.status === 409 || error.status === 429 || error.status >= 500;
}

/** What goes in `last_error`: Resend's status and error code, never the message (it can quote the address). */
function describeSendError(error: unknown): string {
    if (error instanceof EmailSendError) {
        return error.status === 0 ? "network error" : `HTTP ${error.status}${error.code ? ` ${error.code}` : ""}`;
    }
    return "unexpected error";
}

/**
 * Sends a logged email, retrying quickly a couple of times, and records how it went.
 *
 * @returns The row's status afterwards; `null` when another sender claimed it first.
 */
async function sendLogged(deps: DeliveryDeps, client: Client, email: LoggedEmail, prepared: Extract<Prepared, { kind: "ready" }>): Promise<EmailStatus | null> {
    const label = `${email.template} for ${email.registration_id}`;
    const toAddress = prepared.to.join(", ");
    let attempts = email.attempts;
    let lastError = "not_configured";

    for (let tryNumber = 0; tryNumber < EMAIL_SEND_TRIES; tryNumber++) {
        if (tryNumber > 0) await deps.sleep(RETRY_DELAYS_MS[tryNumber - 1] ?? 3_000);

        // Claim the row for this try; someone else bumped it first (or it's been sent) if nothing comes back
        const claim = await client
            .from("email_log")
            .update({ attempts: attempts + 1, to_address: toAddress })
            .eq("id", email.id)
            .eq("attempts", attempts)
            .neq("status", "sent")
            .select("id");
        if (claim.error) {
            console.error(`[email] ${label}: couldn't claim the log row (${describeDbError(claim.error)})`);
            return email.status;
        }
        if (claim.data.length === 0) return null;
        attempts += 1;

        if (!deps.config) break;

        try {
            const sent = await deps.send(
                { to: prepared.to, subject: prepared.email.subject, html: prepared.email.html, text: prepared.email.text, idempotencyKey: email.id },
                deps.config,
            );
            const { error } = await client
                .from("email_log")
                .update({ status: "sent", sent_at: deps.now().toISOString(), resend_message_id: sent.id, last_error: null })
                .eq("id", email.id);
            if (error) console.error(`[email] ${label}: sent (${sent.id}) but couldn't record it (${describeDbError(error)})`);
            console.log(`[email] ${label}: sent (${sent.id})`);
            return "sent";
        } catch (error) {
            lastError = describeSendError(error);
            console.warn(`[email] ${label}: try ${tryNumber + 1} failed (${lastError})`);
            if (!isRetryable(error)) break;
        }
    }

    const { error } = await client.from("email_log").update({ status: "failed", last_error: lastError }).eq("id", email.id);
    if (error) console.error(`[email] ${label}: couldn't record the failure (${describeDbError(error)})`);
    console.error(`[email] ${label}: not sent (${lastError}); it will be retried`);
    return "failed";
}

/** Marks an email that can never be sent (e.g. its link closed), so the daily retry leaves it alone. */
async function recordObsolete(client: Client, email: LoggedEmail, reason: string): Promise<void> {
    console.warn(`[email] ${email.template} for ${email.registration_id}: not sent, ${reason}`);
    await client
        .from("email_log")
        .update({ status: "failed", last_error: `not sent: ${reason}`.slice(0, 200), attempts: Math.max(email.attempts, EMAIL_MAX_ATTEMPTS) })
        .eq("id", email.id);
}

// Entry points -------------------------------------------------------------------------------------

/**
 * What happened to one requested email: `sent` or `failed` (logged, and retried later), `skipped`
 * (shouldn't or can't go, nothing logged), `duplicate` (its key was already logged), or `error`
 * (couldn't even be logged).
 */
export type DeliveryOutcome = "sent" | "failed" | "skipped" | "duplicate" | "error";

/**
 * Logs and sends each email once. Never throws.
 *
 * @remarks
 * An email whose idempotency key is already in `email_log` is left alone: it was sent, or is being
 * sent or retried, already.
 *
 * @returns One outcome per request, in order.
 */
export async function deliverEmails(requests: readonly EmailRequest[], deps: DeliveryDeps = defaultDeps()): Promise<DeliveryOutcome[]> {
    const { client } = deps;
    if (!client) {
        console.error("[email] SUPABASE_SECRET_KEY isn't set, so no emails can be logged or sent");
        return requests.map(() => "error");
    }

    const outcomes: DeliveryOutcome[] = [];
    for (const request of requests) {
        outcomes.push(await deliverOne(deps, client, request));
    }
    return outcomes;
}

async function deliverOne(deps: DeliveryDeps, client: Client, request: EmailRequest): Promise<DeliveryOutcome> {
    const label = `${request.template} for ${request.registrationId}`;
    try {
        const prepared = await prepare(deps, client, {
            registration_id: request.registrationId,
            template: request.template,
            difference_payment_id: request.differencePaymentId ?? null,
        });
        if (prepared.kind === "skip" || prepared.kind === "obsolete") {
            console.warn(`[email] ${label}: skipped, ${prepared.reason}`);
            return "skipped";
        }
        if (prepared.kind === "error") {
            console.error(`[email] ${label}: not queued, ${prepared.reason}`);
            return "error";
        }

        const inserted = await client
            .from("email_log")
            .upsert(
                {
                    registration_id: request.registrationId,
                    template: request.template,
                    trigger: request.trigger,
                    idempotency_key: request.idempotencyKey,
                    to_address: prepared.to.join(", "),
                    requested_by: request.trigger === "manual" ? (request.requestedBy ?? null) : null,
                    difference_payment_id: request.differencePaymentId ?? null,
                },
                { onConflict: "idempotency_key", ignoreDuplicates: true },
            )
            .select(LOGGED_EMAIL_COLUMNS);
        if (inserted.error) {
            console.error(`[email] ${label}: couldn't log it (${describeDbError(inserted.error)})`);
            return "error";
        }
        const row = inserted.data[0];
        if (!row) {
            console.log(`[email] ${label}: already handled`);
            return "duplicate";
        }

        const status = await sendLogged(deps, client, row, prepared);
        // null: another sender claimed it first, so it's being sent; queued: the claim itself failed
        if (status === null || status === "sent") return "sent";
        return status === "failed" ? "failed" : "error";
    } catch (error) {
        console.error(`[email] ${label}: ${error instanceof Error ? error.message : String(error)}`);
        return "error";
    }
}

/**
 * Which of a status's automatic emails apply to this registration.
 *
 * @remarks
 * A refund that comes from rejecting a membership doesn't get "refund processed": the "membership
 * not verified" email already told them the refund was on its way. If Stripe's refund webhook lands
 * before the rejection is recorded, both can go out; the wording of each still holds.
 */
export async function planStatusEmails(client: Client, registrationId: string, templates: readonly EmailTemplate[]): Promise<EmailTemplate[]> {
    if (!templates.includes("refund_processed")) return [...templates];

    const { data, error } = await client
        .from("registration_audit_log")
        .select("id")
        .eq("registration_id", registrationId)
        .eq("action", "membership_rejected")
        .limit(1);
    if (error) {
        console.error(`[email] couldn't check ${registrationId} for a rejection (${describeDbError(error)})`);
        return [...templates];
    }
    return data.length > 0 ? templates.filter((template) => template !== "refund_processed") : [...templates];
}

/** Sends a status's automatic emails, each at most once per registration. Never throws. */
export async function deliverStatusEmails(
    registrationId: string,
    templates: readonly EmailTemplate[],
    deps: DeliveryDeps = defaultDeps(),
): Promise<void> {
    if (!deps.client) {
        console.error("[email] SUPABASE_SECRET_KEY isn't set, so no emails can be logged or sent");
        return;
    }
    const planned = await planStatusEmails(deps.client, registrationId, templates);
    await deliverEmails(
        planned.map((template) => ({
            registrationId,
            template,
            trigger: "automatic" as const,
            idempotencyKey: automaticEmailKey(template, registrationId),
        })),
        deps,
    );
}

/**
 * Sends the receipt for a paid difference link (P2-19b), found by its Checkout Session: one per
 * link. Never throws.
 */
export async function deliverDifferenceReceipt(
    registrationId: string,
    checkoutSessionId: string,
    deps: DeliveryDeps = defaultDeps(),
): Promise<void> {
    const { client } = deps;
    if (!client) {
        console.error("[email] SUPABASE_SECRET_KEY isn't set, so no emails can be logged or sent");
        return;
    }
    const { data, error } = await client
        .from("membership_difference_payments")
        .select("id")
        .eq("registration_id", registrationId)
        .eq("checkout_session_id", checkoutSessionId)
        .maybeSingle();
    if (error || !data) {
        console.error(`[email] payment_receipt for ${registrationId}: couldn't find the difference link (${error ? describeDbError(error) : "no row"})`);
        return;
    }
    await deliverEmails(
        [
            {
                registrationId,
                template: "payment_receipt",
                trigger: "automatic",
                idempotencyKey: automaticEmailKey("payment_receipt", registrationId, data.id),
                differencePaymentId: data.id,
            },
        ],
        deps,
    );
}

/**
 * Sends a registration's attendee emails again at an admin's request (P2-24), each as a new send
 * (`manualEmailKey`, logged as `manual` with who asked). Never throws.
 *
 * @param templates - What to resend; `payment_receipt` resends every receipt the registration has
 *   (the registration payment's, and one per paid difference).
 * @param requestedBy - The admin's user id.
 */
export async function resendEmails(
    registrationId: string,
    templates: readonly EmailTemplate[],
    requestedBy: string,
    deps: DeliveryDeps = defaultDeps(),
): Promise<DeliveryOutcome[]> {
    const { client } = deps;
    if (!client) return templates.map(() => "error");

    const manual = (template: EmailTemplate, differencePaymentId: string | null = null): EmailRequest => ({
        registrationId,
        template,
        trigger: "manual",
        idempotencyKey: manualEmailKey(),
        requestedBy,
        differencePaymentId,
    });

    const requests: EmailRequest[] = [];
    for (const template of templates) {
        if (template !== "payment_receipt") {
            requests.push(manual(template));
            continue;
        }
        const { data, error } = await client
            .from("membership_difference_payments")
            .select("id")
            .eq("registration_id", registrationId)
            .eq("status", "paid")
            .order("paid_at");
        if (error) {
            console.error(`[email] couldn't find ${registrationId}'s paid differences (${describeDbError(error)})`);
            return ["error"];
        }
        requests.push(manual(template), ...data.map((link) => manual(template, link.id)));
    }
    return deliverEmails(requests, deps);
}

export type RetryResult = { ok: true; status: EmailStatus } | { ok: false; reason: "not_found" | "busy" | "error" };

async function retryLogged(deps: DeliveryDeps, client: Client, email: LoggedEmail): Promise<RetryResult> {
    if (email.status === "sent") return { ok: true, status: "sent" };

    const prepared = await prepare(deps, client, email);
    if (prepared.kind === "ready") {
        const status = await sendLogged(deps, client, email, prepared);
        return status ? { ok: true, status } : { ok: false, reason: "busy" };
    }
    if (prepared.kind === "error") {
        console.error(`[email] ${email.template} for ${email.registration_id}: retry failed, ${prepared.reason}`);
        return { ok: false, reason: "error" };
    }
    await recordObsolete(client, email, prepared.reason);
    return { ok: true, status: "failed" };
}

/**
 * Retries one logged email now, whatever its attempts so far (the attendee page's Retry button).
 * Never throws.
 */
export async function retryEmail(emailId: string, deps: DeliveryDeps = defaultDeps()): Promise<RetryResult> {
    const { client } = deps;
    if (!client) return { ok: false, reason: "error" };
    try {
        const { data, error } = await client.from("email_log").select(LOGGED_EMAIL_COLUMNS).eq("id", emailId).maybeSingle();
        if (error) {
            console.error(`[email] couldn't load ${emailId} to retry (${describeDbError(error)})`);
            return { ok: false, reason: "error" };
        }
        if (!data) return { ok: false, reason: "not_found" };
        return await retryLogged(deps, client, data);
    } catch (error) {
        console.error(`[email] retry of ${emailId} failed: ${error instanceof Error ? error.message : String(error)}`);
        return { ok: false, reason: "error" };
    }
}

export interface RetrySweepResult {
    found: number;
    sent: number;
    failed: number;
}

/**
 * Retries unsent emails left alone for a while (the daily cron). Never throws.
 *
 * @remarks
 * Picks up `queued` rows (a send that never finished, e.g. the function was stopped) and `failed`
 * ones with fewer than {@link EMAIL_MAX_ATTEMPTS} attempts, untouched for
 * {@link EMAIL_RETRY_AFTER_MINUTES}, oldest first.
 */
export async function retryUnsentEmails(limit = 50, deps: DeliveryDeps = defaultDeps()): Promise<RetrySweepResult> {
    const result: RetrySweepResult = { found: 0, sent: 0, failed: 0 };
    const { client } = deps;
    if (!client) return result;

    const cutoff = new Date(deps.now().getTime() - EMAIL_RETRY_AFTER_MINUTES * 60_000).toISOString();
    const { data, error } = await client
        .from("email_log")
        .select(LOGGED_EMAIL_COLUMNS)
        .in("status", ["queued", "failed"])
        .lt("attempts", EMAIL_MAX_ATTEMPTS)
        .lt("updated_at", cutoff)
        .order("created_at")
        .limit(limit);
    if (error) {
        console.error(`[email] couldn't find unsent emails (${describeDbError(error)})`);
        return result;
    }

    result.found = data.length;
    for (const email of data) {
        try {
            const outcome = await retryLogged(deps, client, email);
            if (outcome.ok && outcome.status === "sent") result.sent += 1;
            else result.failed += 1;
        } catch (error) {
            result.failed += 1;
            console.error(`[email] retry of ${email.id} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    return result;
}
