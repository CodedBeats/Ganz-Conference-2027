/**
 * What the admin registration actions (approve now; the price difference and reject next) take
 * and return, and which of them apply to a registration.
 *
 * @remarks
 * Client-safe, so the buttons and the `"use server"` file (`adminActions.ts`) share one set of
 * types and one rule for when each button shows. The database functions re-check everything.
 *
 * @module
 */
import { z } from "zod";
import type { HandledError } from "@/lib/errors";
import type { EmailStatus } from "./emails";
import { REGISTRATION_STATUS_LABELS, type RegistrationStatus } from "./status";

/** Every action takes the registration it acts on, and nothing else from the client decides anything. */
export const registrationActionSchema = z.object({
    registrationId: z.uuid({ error: "That registration couldn't be found." }),
});
export type RegistrationActionInput = z.input<typeof registrationActionSchema>;

/** Longest reason an admin can give for rejecting. Mirrors the `reason` check on `registration_audit_log`. */
export const REJECT_REASON_MAX_LENGTH = 500;

/** Rejecting a membership also takes an optional reason, kept in the registration's history. */
export const rejectMembershipSchema = registrationActionSchema.extend({
    reason: z
        .string()
        .trim()
        .max(REJECT_REASON_MAX_LENGTH, { error: `Keep the reason to ${REJECT_REASON_MAX_LENGTH} characters or fewer.` })
        .optional()
        .transform((reason) => reason || undefined),
});
export type RejectMembershipInput = z.input<typeof rejectMembershipSchema>;

/**
 * The result of a status-changing admin action.
 *
 * @remarks
 * `applied: false` means the registration had already moved on (a double-click, or a page opened
 * before someone else acted), so nothing changed; `status` is where it is now.
 */
export type RegistrationActionResult =
    | { ok: true; applied: boolean; status: RegistrationStatus }
    | { ok: false; error: HandledError };

/** The result of making a "pay the difference" link (P2-23b). */
export type DifferenceLinkResult = { ok: true; url: string; expiresAt: string } | { ok: false; error: HandledError };

/** Retrying a logged email takes its `email_log` id (P2-19). */
export const retryEmailSchema = z.object({
    emailId: z.uuid({ error: "That email couldn't be found." }),
});
export type RetryEmailInput = z.input<typeof retryEmailSchema>;

/** The result of retrying an email: `status` is the email's status afterwards (`failed` if it still couldn't go). */
export type RetryEmailResult = { ok: true; status: EmailStatus } | { ok: false; error: HandledError };

/** The buttons the detail page can show. */
export const ATTENDEE_ACTIONS = ["approve", "charge_difference", "reject"] as const;
export type AttendeeAction = (typeof ATTENDEE_ACTIONS)[number];

/**
 * The actions that apply to a registration in `status`.
 *
 * @remarks
 * Only a registration awaiting a membership check (always a member, by the DB constraints) has
 * anything to do: approve it once the membership is found, send a link to pay the difference to
 * the non-member price when it isn't, or reject and refund it when they've done neither in time.
 */
export function availableActions(status: RegistrationStatus): readonly AttendeeAction[] {
    return status === "awaiting_verification" ? ["approve", "charge_difference", "reject"] : [];
}

/** Shown in the actions area when nothing applies to the registration's status. */
export const NO_ACTIONS_MESSAGE = "There's nothing to do for a registration in this status.";

/** The note shown when an action found the registration had already moved on. */
export function alreadyMovedOnMessage(status: RegistrationStatus): string {
    return `Nothing changed: this registration is already "${REGISTRATION_STATUS_LABELS[status]}". The page now shows its current status.`;
}
