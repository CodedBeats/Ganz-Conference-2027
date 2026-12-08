/**
 * Reads the `/register` form's `FormData` into the shape `registrationInputSchema` checks.
 *
 * @remarks
 * Used by the form (client-side check before submitting) and the server action, so both validate
 * exactly the same thing. Field names are the schema keys, except the flattened membership fields
 * ({@link REGISTER_FIELD_NAMES}).
 *
 * Client-safe.
 *
 * @module
 */
import { PRONOUN_OPTIONS, PRONOUN_OTHER } from "./options";

/** Input names that aren't simply a schema key. */
export const REGISTER_FIELD_NAMES = {
    membershipChoice: "membershipChoice",
    membershipName: "membershipName",
    membershipEmail: "membershipEmail",
    /** The pronoun radios. The typed "Other" text is the `pronouns` input itself. */
    pronounsChoice: "pronounsChoice",
    /**
     * The spam trap: visually hidden and skipped by keyboard and autofill, so only bots fill it in.
     * A neutral name, so browsers don't autofill it for real people.
     */
    honeypot: "hp_extra_info",
} as const;

const TEXT_FIELDS = [
    "ticketOption",
    "quotedTier",
    "fullName",
    "email",
    "phone",
    "dietaryDetails",
    "accessRequirements",
    "connectionToGestalt",
    "heardAbout",
    "policyVersion",
] as const;

const textValue = (formData: FormData, name: string): string => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
};

/**
 * The pronouns to store: the picked choice as written, or the typed text when "Other" is picked.
 * Anything else (nothing picked, "Prefer not to say") gives `""`, which the schema stores as `null`.
 */
const pronounsValue = (formData: FormData): string => {
    const picked = textValue(formData, REGISTER_FIELD_NAMES.pronounsChoice);
    const option = PRONOUN_OPTIONS.find((candidate) => candidate === picked);
    if (option) return option;
    return picked === PRONOUN_OTHER ? textValue(formData, "pronouns") : "";
};

/** Whether the spam trap was filled in. */
export function isHoneypotFilled(formData: FormData): boolean {
    return textValue(formData, REGISTER_FIELD_NAMES.honeypot).trim() !== "";
}

/**
 * Builds the object to validate from the submitted form.
 *
 * @remarks
 * Deliberately doesn't validate or coerce beyond the form's own encoding: missing text becomes
 * `""`, unticked checkboxes become `false` or `[]`, and the schema decides what's acceptable.
 * A non-member's verification fields are never included, even if they were somehow submitted.
 * The honeypot is never part of the result (the schema is strict, so it would be rejected).
 */
export function formDataToRegistrationInput(formData: FormData): Record<string, unknown> {
    const choice = textValue(formData, REGISTER_FIELD_NAMES.membershipChoice);
    const membership =
        choice === "current_member" || choice === "joining_member"
            ? {
                  choice,
                  name: textValue(formData, REGISTER_FIELD_NAMES.membershipName),
                  email: textValue(formData, REGISTER_FIELD_NAMES.membershipEmail),
              }
            : { choice };

    return {
        ...Object.fromEntries(TEXT_FIELDS.map((name) => [name, textValue(formData, name)])),
        pronouns: pronounsValue(formData),
        membership,
        dietary: formData.getAll("dietary").filter((value) => typeof value === "string"),
        policyAccepted: formData.get("policyAccepted") === "on",
    };
}
