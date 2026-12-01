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
import { REGISTRATION_STATUS_LABELS, type RegistrationStatus } from "./status";

/** Every action takes the registration it acts on, and nothing else from the client decides anything. */
export const registrationActionSchema = z.object({
    registrationId: z.uuid({ error: "That registration couldn't be found." }),
});
export type RegistrationActionInput = z.input<typeof registrationActionSchema>;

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

/** The buttons the detail page can show. */
export const ATTENDEE_ACTIONS = ["approve"] as const;
export type AttendeeAction = (typeof ATTENDEE_ACTIONS)[number];

/**
 * The actions that apply to a registration in `status`.
 *
 * @remarks
 * Mirrors the admin moves in `TRANSITIONS`; only a registration awaiting a membership check can be
 * approved, which the DB constraints already limit to members.
 */
export function availableActions(status: RegistrationStatus): readonly AttendeeAction[] {
    return status === "awaiting_verification" ? ["approve"] : [];
}

/** Shown in the actions area when nothing applies to the registration's status. */
export const NO_ACTIONS_MESSAGE = "There's nothing to do for a registration in this status.";

/** The note shown when an action found the registration had already moved on. */
export function alreadyMovedOnMessage(status: RegistrationStatus): string {
    return `Nothing changed: this registration is already "${REGISTRATION_STATUS_LABELS[status]}". The page now shows its current status.`;
}
