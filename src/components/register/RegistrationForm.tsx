"use client";

import { useRef, useState, useTransition, type FormEvent, type ReactNode, type Ref } from "react";
import { cn } from "@/lib/utils";
import {
    APPROVAL_TURNAROUND,
    JOIN_GANZ_NOTE,
    JOIN_GANZ_URL,
    MEMBERSHIP_CHECK_FAILED_NOTE,
    SALES_PAUSED_MESSAGE,
} from "@/lib/registration/config";
import { formDataToRegistrationInput, REGISTER_FIELD_NAMES } from "@/lib/registration/formData";
import {
    AUDIENCE_LABELS,
    audienceFor,
    DIETARY_REQUIREMENT_LABELS,
    DIETARY_REQUIREMENTS,
    GESTALT_CONNECTION_LABELS,
    GESTALT_CONNECTIONS,
    HEARD_ABOUT_LABELS,
    HEARD_ABOUT_OPTIONS,
    MEMBERSHIP_CHOICE_LABELS,
    MEMBERSHIP_CHOICES,
    PRICE_TIER_LABELS,
    PRONOUN_OPTIONS,
    PRONOUN_OTHER,
    PRONOUN_PREFER_NOT_TO_SAY,
    TICKET_OPTION_LABELS,
    TICKET_OPTIONS,
    type DietaryRequirement,
    type GestaltConnection,
    type HeardAbout,
    type MembershipChoice,
    type PronounOption,
    type TicketOption,
} from "@/lib/registration/options";
import type { RegisterPreselection } from "@/lib/registration/params";
import { ticketAvailability, type TicketAvailability } from "@/lib/registration/pricing";
import type { RegistrationOffer } from "@/lib/registration/quote";
import {
    CREATE_REGISTRATION_ERROR_MESSAGES,
    FIELD_LIMITS,
    REGISTRATION_FIELD_PATHS,
    registrationInputSchema,
    toFieldErrors,
    type CreateRegistrationResult,
    type RegistrationFieldErrors,
    type RegistrationFieldPath,
} from "@/lib/registration/schema";
import {
    CHOICE_CLASS,
    CHOICE_INPUT_CLASS,
    errorProps,
    FieldError,
    groupErrorProps,
    FieldShell,
    fieldId,
    FormSection,
    HINT_CLASS,
    INPUT_CLASS,
} from "./FormFields";

export interface RegistrationFormProps {
    /** `submitRegistration`, passed in from the page so this component never imports server code. */
    action: (previous: CreateRegistrationResult, formData: FormData) => Promise<CreateRegistrationResult>;
    /** Sends the browser to Stripe Checkout. Defaults to a full page load; tests pass their own. */
    navigate?: (url: string) => void;
    offer: RegistrationOffer;
    /** The agreement checkbox sentence, and the version of the terms the server will check. */
    policy: { agreement: string; version: string };
    /**
     * The privacy statement and terms, shown above the agreement checkbox. Rendered by the page
     * (`RegisterTerms`) so admins can edit it in place, which this client component can't do itself.
     */
    terms: ReactNode;
    /** From the `/register?option=…&audience=…` link; the person can change both. */
    preselection: RegisterPreselection;
}

interface Values {
    membershipChoice: MembershipChoice | "";
    membershipName: string;
    membershipEmail: string;
    ticketOption: TicketOption | "";
    fullName: string;
    pronounsChoice: PronounChoice;
    /** The typed pronouns, used only when "Other" is picked. */
    pronouns: string;
    email: string;
    phone: string;
    dietary: DietaryRequirement[];
    dietaryDetails: string;
    accessRequirements: string;
    connectionToGestalt: GestaltConnection | "";
    heardAbout: HeardAbout | "";
    policyAccepted: boolean;
}

/** A pronoun radio's value: one of the options, "Other" (type your own), prefer not to say, or `""` for nothing picked. */
type PronounChoice = PronounOption | typeof PRONOUN_OTHER | typeof PRONOUN_PREFER_NOT_TO_SAY | "";

/** The pronoun radios, in order. "Prefer not to say" comes first, like the selects' empty option. */
const PRONOUN_CHOICES: readonly { value: Exclude<PronounChoice, "">; label: string }[] = [
    { value: PRONOUN_PREFER_NOT_TO_SAY, label: "Prefer not to say" },
    ...PRONOUN_OPTIONS.map((option) => ({ value: option, label: option })),
    { value: PRONOUN_OTHER, label: "Other" },
];

/** Which error each value clears when it's edited. */
const ERROR_PATH = {
    membershipChoice: "membership",
    membershipName: "membership.name",
    membershipEmail: "membership.email",
    ticketOption: "ticketOption",
    fullName: "fullName",
    pronounsChoice: "pronouns",
    pronouns: "pronouns",
    email: "email",
    phone: "phone",
    dietary: "dietary",
    dietaryDetails: "dietaryDetails",
    accessRequirements: "accessRequirements",
    connectionToGestalt: "connectionToGestalt",
    heardAbout: "heardAbout",
    policyAccepted: "policyAccepted",
} as const satisfies Record<keyof Values, RegistrationFieldPath>;

// "on_sale" while prices can't be loaded: the form is blocked by its own notice then
const optionAvailability = (offer: RegistrationOffer, option: TicketOption): TicketAvailability =>
    offer.isAvailable ? ticketAvailability(option, offer.placesLeft, offer.isSalesPaused) : "on_sale";

// why nothing can be bought at all (paused, or the whole conference is full), shown above the form
const closedNotice = (offer: RegistrationOffer): string | null => {
    if (!offer.isAvailable) return null;
    const availability = optionAvailability(offer, "conference_only");
    if (availability === "paused") return SALES_PAUSED_MESSAGE;
    if (availability === "conference_sold_out") return CREATE_REGISTRATION_ERROR_MESSAGES.conference_sold_out;
    return null;
};

/**
 * Starting values. A non-member link preselects that answer; a member link can't tell a current
 * member from someone joining, so it only shows member prices until they choose. A preselected
 * ticket is dropped when it can't be bought (sold out or sales paused).
 */
function initialValues(preselection: RegisterPreselection, offer: RegistrationOffer): Values {
    const option = preselection.ticketOption;
    const canPreselect = option !== undefined && optionAvailability(offer, option) === "on_sale";
    return {
        membershipChoice: preselection.audience === "non_member" ? "non_member" : "",
        membershipName: "",
        membershipEmail: "",
        ticketOption: canPreselect ? option : "",
        fullName: "",
        pronounsChoice: "",
        pronouns: "",
        email: "",
        phone: "",
        dietary: [],
        dietaryDetails: "",
        accessRequirements: "",
        connectionToGestalt: "",
        heardAbout: "",
        policyAccepted: false,
    };
}

// the line under an option: the bundle's places left while it's on sale, or why it can't be bought
// (nothing while paused: the notice at the top already says so)
const optionStatusText = (offer: RegistrationOffer, option: TicketOption): string | null => {
    if (!offer.isAvailable) return null;
    const availability = optionAvailability(offer, option);
    if (availability === "sold_out") return "Sold out - three-day conference only is still available";
    if (availability === "conference_sold_out") return "Sold out";
    if (availability === "paused" || option !== "conference_workshop") return null;
    const placesLeft = offer.placesLeft[option];
    return `${placesLeft} ${placesLeft === 1 ? "place" : "places"} left`;
};

/**
 * The registration form (Michelle's form, received 6 Nov): membership and ticket, attendee details,
 * dietary, access, about you, and the terms.
 *
 * @remarks
 * Submitting runs `registrationInputSchema` here first, so most mistakes show without a round trip,
 * then calls the server action, which checks everything again, saves the registration as pending
 * and returns the Stripe Checkout URL to go to.
 *
 * Values are controlled state so they survive a refused submission, and the first field with an
 * error is focused after each attempt.
 */
export const RegistrationForm = ({ action, navigate = goTo, offer, policy, terms, preselection }: RegistrationFormProps) => {
    const [values, setValues] = useState<Values>(() => initialValues(preselection, offer));
    const [fieldErrors, setFieldErrors] = useState<RegistrationFieldErrors>({});
    const [result, setResult] = useState<CreateRegistrationResult>({ status: "idle" });
    const [isPending, startTransition] = useTransition();
    const outcomeRef = useRef<HTMLDivElement>(null);
    // Set synchronously, so a second click before the button re-renders as disabled does nothing
    const isSubmittingRef = useRef(false);

    const clearError = (path: RegistrationFieldPath) =>
        setFieldErrors((prev) => (prev[path] ? { ...prev, [path]: undefined } : prev));

    const setValue = <K extends keyof Values>(key: K, value: Values[K]) => {
        setValues((prev) => ({ ...prev, [key]: value }));
        clearError(ERROR_PATH[key]);
    };

    const toggleDietary = (value: DietaryRequirement, isChecked: boolean) => {
        setValues((prev) => {
            if (!isChecked) return { ...prev, dietary: prev.dietary.filter((item) => item !== value) };
            // "No dietary requirements" stands alone, so picking it clears the rest and vice versa
            if (value === "none") return { ...prev, dietary: ["none"] };
            return { ...prev, dietary: [...prev.dietary.filter((item) => item !== "none"), value] };
        });
        clearError("dietary");
    };

    const copyMyDetails = () => {
        setValues((prev) => ({ ...prev, membershipName: prev.fullName, membershipEmail: prev.email }));
        clearError("membership.name");
        clearError("membership.email");
    };

    const focusFirstError = (errors: RegistrationFieldErrors) => {
        const first = REGISTRATION_FIELD_PATHS.find((path) => errors[path]?.length);
        if (first) document.getElementById(fieldId(first))?.focus();
    };

    /**
     * Validates, then sends the form to the server once.
     *
     * @remarks
     * The ref lock stops a double click sending two submissions, and stays locked after a redirect
     * so nothing can be sent while the browser leaves for Stripe. The server has its own guard for
     * anything that gets past this (the same answers reuse the same registration).
     */
    const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (isSubmittingRef.current) return;
        const formData = new FormData(event.currentTarget);

        const parsed = registrationInputSchema.safeParse(formDataToRegistrationInput(formData));
        if (!parsed.success) {
            const errors = toFieldErrors(parsed.error);
            setFieldErrors(errors);
            setResult({ status: "idle" });
            focusFirstError(errors);
            return;
        }

        isSubmittingRef.current = true;
        setFieldErrors({});
        startTransition(async () => {
            let next: CreateRegistrationResult;
            try {
                next = await action(result, formData);
            } catch {
                next = { status: "error", error: "payment_unavailable" };
            }

            setResult(next);
            if (next.status === "redirect") {
                navigate(next.checkoutUrl);
                return;
            }

            isSubmittingRef.current = false;
            if (next.status === "invalid") {
                setFieldErrors(next.fieldErrors);
                focusFirstError(next.fieldErrors);
            } else if (next.status !== "idle") {
                outcomeRef.current?.focus();
            }
        });
    };

    const notice = closedNotice(offer);
    const audience = values.membershipChoice ? audienceFor(values.membershipChoice) : (preselection.audience ?? null);
    const isMember = values.membershipChoice === "current_member" || values.membershipChoice === "joining_member";
    const selectedPrice =
        offer.isAvailable && audience && values.ticketOption ? offer.prices[audience][values.ticketOption] : null;
    const errorsFor = (path: RegistrationFieldPath) => fieldErrors[path];
    const isRedirecting = result.status === "redirect";

    return (
        <form onSubmit={handleSubmit} noValidate className="relative grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
            {/* spam trap: hidden from people and assistive tech, only bots fill it in */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label>
                    Leave this empty
                    <input type="text" name={REGISTER_FIELD_NAMES.honeypot} tabIndex={-1} autoComplete="off" defaultValue="" />
                </label>
            </div>
            <input type="hidden" name="quotedTier" value={offer.isAvailable ? offer.tier : ""} />
            <input type="hidden" name="policyVersion" value={policy.version} />

            <div className="min-w-0 space-y-6">
                {!offer.isAvailable && (
                    <p role="alert" className="rounded-2xl bg-gold/40 px-5 py-4 text-teal-dark">
                        Registration prices couldn&apos;t be loaded right now, so the form can&apos;t be submitted. Please try
                        again in a little while.
                    </p>
                )}
                {notice && (
                    <p role="alert" className="rounded-2xl bg-gold/40 px-5 py-4 text-teal-dark">
                        {notice}
                    </p>
                )}

                {/* Section 1: membership and ticket */}
                <FormSection number={1} title="Membership and registration">
                    <fieldset id={fieldId("membership")} tabIndex={-1} {...groupErrorProps("membership", errorsFor("membership"))} className="outline-none">
                        <legend className="mb-2 font-medium">Are you a GANZ member?</legend>
                        <p className={HINT_CLASS}>
                            GANZ members receive $150 off. Your membership needs to be active when you register.
                        </p>
                        <div className="space-y-3">
                            {MEMBERSHIP_CHOICES.map((choice) => (
                                <label key={choice} className={CHOICE_CLASS}>
                                    <input
                                        type="radio"
                                        name={REGISTER_FIELD_NAMES.membershipChoice}
                                        value={choice}
                                        checked={values.membershipChoice === choice}
                                        onChange={() => setValue("membershipChoice", choice)}
                                        className={CHOICE_INPUT_CLASS}
                                    />
                                    <span>{MEMBERSHIP_CHOICE_LABELS[choice]}</span>
                                </label>
                            ))}
                        </div>
                        <FieldError path="membership" errors={errorsFor("membership")} />
                    </fieldset>

                    {values.membershipChoice === "joining_member" && (
                        <div className="rounded-2xl bg-teal-pale px-5 py-4 text-base leading-relaxed">
                            <p className="mb-2">
                                Join GANZ on the main GANZ website first, then come back to this page to finish registering
                                at the member price. This page stays open while you do.
                            </p>
                            <p className="mb-3 text-teal-dark/75">{JOIN_GANZ_NOTE}</p>
                            <a href={JOIN_GANZ_URL} target="_blank" rel="noopener noreferrer" className="btn-pill btn-dark hover:bg-teal hover:text-cream">
                                Join GANZ (opens in a new tab)
                            </a>
                        </div>
                    )}

                    {isMember && (
                        <div className="space-y-4 rounded-2xl border border-teal-dark/10 px-5 py-5">
                            <div className="space-y-2 text-base leading-relaxed text-teal-dark/80">
                                <p>
                                    GANZ will check your membership after you pay, using the name and email you joined with.
                                    This usually takes {APPROVAL_TURNAROUND.label}, and your registration stays pending until
                                    GANZ confirm your membership.
                                </p>
                                <p>{MEMBERSHIP_CHECK_FAILED_NOTE}</p>
                            </div>
                            <button type="button" onClick={copyMyDetails} className="text-sm font-medium text-teal underline underline-offset-4">
                                Same as my details below
                            </button>
                            <FieldShell path="membership.name" label="Name you joined GANZ with" errors={errorsFor("membership.name")}>
                                <input
                                    id={fieldId("membership.name")}
                                    name={REGISTER_FIELD_NAMES.membershipName}
                                    autoComplete="name"
                                    maxLength={FIELD_LIMITS.name}
                                    value={values.membershipName}
                                    onChange={(event) => setValue("membershipName", event.target.value)}
                                    {...errorProps("membership.name", errorsFor("membership.name"))}
                                    className={INPUT_CLASS}
                                />
                            </FieldShell>
                            <FieldShell path="membership.email" label="Email you joined GANZ with" errors={errorsFor("membership.email")}>
                                <input
                                    id={fieldId("membership.email")}
                                    type="email"
                                    name={REGISTER_FIELD_NAMES.membershipEmail}
                                    autoComplete="email"
                                    maxLength={FIELD_LIMITS.email}
                                    value={values.membershipEmail}
                                    onChange={(event) => setValue("membershipEmail", event.target.value)}
                                    {...errorProps("membership.email", errorsFor("membership.email"))}
                                    className={INPUT_CLASS}
                                />
                            </FieldShell>
                        </div>
                    )}

                    <fieldset id={fieldId("ticketOption")} tabIndex={-1} {...groupErrorProps("ticketOption", errorsFor("ticketOption"))} className="outline-none">
                        <legend className="mb-2 font-medium">Registration option</legend>
                        <p className={HINT_CLASS}>
                            {offer.isAvailable
                                ? `${PRICE_TIER_LABELS[offer.tier]} prices${audience ? ` for ${AUDIENCE_LABELS[audience]}` : ""}.`
                                : "Prices to be confirmed."}
                            {!audience && " Choose your membership above to see your price."}
                        </p>
                        <div className="space-y-3">
                            {TICKET_OPTIONS.map((option) => {
                                const price = offer.isAvailable && audience ? offer.prices[audience][option] : null;
                                const isOnSale = optionAvailability(offer, option) === "on_sale";
                                const isUnavailable = !offer.isAvailable || !isOnSale || (audience !== null && price === null);
                                const statusText = optionStatusText(offer, option);

                                return (
                                    <label key={option} className={CHOICE_CLASS}>
                                        <input
                                            type="radio"
                                            name="ticketOption"
                                            value={option}
                                            checked={values.ticketOption === option}
                                            disabled={isUnavailable}
                                            onChange={() => setValue("ticketOption", option)}
                                            className={CHOICE_INPUT_CLASS}
                                        />
                                        <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                                            <span>
                                                {TICKET_OPTION_LABELS[option]}
                                                {statusText && (
                                                    <span className={cn("block text-sm", isOnSale ? "text-teal" : "font-medium text-red-700")}>
                                                        {statusText}
                                                    </span>
                                                )}
                                            </span>
                                            {price && <span className="text-lg font-bold text-teal">{price}</span>}
                                        </span>
                                    </label>
                                );
                            })}
                        </div>
                        <FieldError path="ticketOption" errors={errorsFor("ticketOption")} />
                    </fieldset>
                </FormSection>

                {/* Section 2: attendee details */}
                <FormSection number={2} title="Your details" description="One person per registration. Groups register separately.">
                    <FieldShell
                        path="fullName"
                        label="Full name"
                        hint="The name you'd like us to use for your registration and name badge."
                        errors={errorsFor("fullName")}
                    >
                        <input
                            id={fieldId("fullName")}
                            name="fullName"
                            autoComplete="name"
                            maxLength={FIELD_LIMITS.name}
                            value={values.fullName}
                            onChange={(event) => setValue("fullName", event.target.value)}
                            {...errorProps("fullName", errorsFor("fullName"))}
                            className={INPUT_CLASS}
                        />
                    </FieldShell>
                    <fieldset>
                        <legend className="mb-2 font-medium">
                            Pronouns
                            <span className="ml-2 text-sm font-normal text-teal-dark/55">(optional)</span>
                        </legend>
                        <p className={HINT_CLASS}>Listed on your name badge if provided.</p>
                        <div className="flex flex-wrap gap-3">
                            {PRONOUN_CHOICES.map((choice) => (
                                <label key={choice.value} className={CHOICE_CLASS}>
                                    <input
                                        type="radio"
                                        name={REGISTER_FIELD_NAMES.pronounsChoice}
                                        value={choice.value}
                                        checked={values.pronounsChoice === choice.value}
                                        onChange={() => setValue("pronounsChoice", choice.value)}
                                        // optional question: clicking the picked choice again clears it
                                        // (a checked radio fires no change event, only this click)
                                        onClick={() => {
                                            if (values.pronounsChoice === choice.value) setValue("pronounsChoice", "");
                                        }}
                                        className={CHOICE_INPUT_CLASS}
                                    />
                                    <span>{choice.label}</span>
                                </label>
                            ))}
                        </div>
                    </fieldset>
                    {values.pronounsChoice === PRONOUN_OTHER && (
                        <FieldShell path="pronouns" label="Your pronouns" errors={errorsFor("pronouns")}>
                            <input
                                id={fieldId("pronouns")}
                                name="pronouns"
                                maxLength={FIELD_LIMITS.pronouns}
                                value={values.pronouns}
                                onChange={(event) => setValue("pronouns", event.target.value)}
                                {...errorProps("pronouns", errorsFor("pronouns"))}
                                className={INPUT_CLASS}
                            />
                        </FieldShell>
                    )}
                    <FieldShell path="email" label="Email" hint="For your confirmation and important conference information." errors={errorsFor("email")}>
                        <input
                            id={fieldId("email")}
                            type="email"
                            name="email"
                            autoComplete="email"
                            maxLength={FIELD_LIMITS.email}
                            value={values.email}
                            onChange={(event) => setValue("email", event.target.value)}
                            {...errorProps("email", errorsFor("email"))}
                            className={INPUT_CLASS}
                        />
                    </FieldShell>
                    <FieldShell path="phone" label="Phone" isOptional hint="Only for urgent conference communication." errors={errorsFor("phone")}>
                        <input
                            id={fieldId("phone")}
                            type="tel"
                            name="phone"
                            autoComplete="tel"
                            maxLength={FIELD_LIMITS.phone}
                            value={values.phone}
                            onChange={(event) => setValue("phone", event.target.value)}
                            {...errorProps("phone", errorsFor("phone"))}
                            className={INPUT_CLASS}
                        />
                    </FieldShell>
                </FormSection>

                {/* Section 3: dietary */}
                <FormSection number={3} title="Dietary requirements">
                    <fieldset id={fieldId("dietary")} tabIndex={-1} {...groupErrorProps("dietary", errorsFor("dietary"))} className="outline-none">
                        <legend className="mb-2 font-medium">Do you have any dietary requirements?</legend>
                        <p className={HINT_CLASS}>Select all that apply.</p>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {DIETARY_REQUIREMENTS.map((value) => (
                                <label key={value} className={CHOICE_CLASS}>
                                    <input
                                        type="checkbox"
                                        name="dietary"
                                        value={value}
                                        checked={values.dietary.includes(value)}
                                        onChange={(event) => toggleDietary(value, event.target.checked)}
                                        className={CHOICE_INPUT_CLASS}
                                    />
                                    <span>{DIETARY_REQUIREMENT_LABELS[value]}</span>
                                </label>
                            ))}
                        </div>
                        <FieldError path="dietary" errors={errorsFor("dietary")} />
                    </fieldset>
                    <FieldShell
                        path="dietaryDetails"
                        label="Dietary details"
                        isOptional
                        hint="Helpful if you selected any requirements, e.g. allergies or how severe they are."
                        errors={errorsFor("dietaryDetails")}
                    >
                        <textarea
                            id={fieldId("dietaryDetails")}
                            name="dietaryDetails"
                            rows={3}
                            maxLength={FIELD_LIMITS.dietaryDetails}
                            value={values.dietaryDetails}
                            onChange={(event) => setValue("dietaryDetails", event.target.value)}
                            {...errorProps("dietaryDetails", errorsFor("dietaryDetails"))}
                            className={INPUT_CLASS}
                        />
                    </FieldShell>
                </FormSection>

                {/* Section 4: access */}
                <FormSection number={4} title="Access requirements">
                    <FieldShell
                        path="accessRequirements"
                        label="Do you have any access, adjustment, sensory or participation needs?"
                        isOptional
                        hint="Share as much or as little as you wish. Only the GANZ organisers can see this."
                        errors={errorsFor("accessRequirements")}
                    >
                        <textarea
                            id={fieldId("accessRequirements")}
                            name="accessRequirements"
                            rows={4}
                            maxLength={FIELD_LIMITS.accessRequirements}
                            value={values.accessRequirements}
                            onChange={(event) => setValue("accessRequirements", event.target.value)}
                            {...errorProps("accessRequirements", errorsFor("accessRequirements"))}
                            className={INPUT_CLASS}
                        />
                    </FieldShell>
                </FormSection>

                {/* Section 5: about you */}
                <FormSection number={5} title="About you">
                    <FieldShell
                        path="connectionToGestalt"
                        label="What best describes your current role or connection to Gestalt practice?"
                        isOptional
                        errors={errorsFor("connectionToGestalt")}
                    >
                        <select
                            id={fieldId("connectionToGestalt")}
                            name="connectionToGestalt"
                            value={values.connectionToGestalt}
                            onChange={(event) => setValue("connectionToGestalt", GESTALT_CONNECTIONS.find((value) => value === event.target.value) ?? "")}
                            {...errorProps("connectionToGestalt", errorsFor("connectionToGestalt"))}
                            className={INPUT_CLASS}
                        >
                            <option value="">Prefer not to say</option>
                            {GESTALT_CONNECTIONS.map((value) => (
                                <option key={value} value={value}>
                                    {GESTALT_CONNECTION_LABELS[value]}
                                </option>
                            ))}
                        </select>
                    </FieldShell>
                    <FieldShell path="heardAbout" label="How did you hear about the conference?" isOptional errors={errorsFor("heardAbout")}>
                        <select
                            id={fieldId("heardAbout")}
                            name="heardAbout"
                            value={values.heardAbout}
                            onChange={(event) => setValue("heardAbout", HEARD_ABOUT_OPTIONS.find((value) => value === event.target.value) ?? "")}
                            {...errorProps("heardAbout", errorsFor("heardAbout"))}
                            className={INPUT_CLASS}
                        >
                            <option value="">Prefer not to say</option>
                            {HEARD_ABOUT_OPTIONS.map((value) => (
                                <option key={value} value={value}>
                                    {HEARD_ABOUT_LABELS[value]}
                                </option>
                            ))}
                        </select>
                    </FieldShell>
                </FormSection>

                {/* Section 6: privacy and terms */}
                <FormSection number={6} title="Privacy and registration terms">
                    {terms}
                    <div>
                        <label className={cn(CHOICE_CLASS, "bg-cream")}>
                            <input
                                id={fieldId("policyAccepted")}
                                type="checkbox"
                                name="policyAccepted"
                                checked={values.policyAccepted}
                                onChange={(event) => setValue("policyAccepted", event.target.checked)}
                                {...errorProps("policyAccepted", errorsFor("policyAccepted"))}
                                className={CHOICE_INPUT_CLASS}
                            />
                            <span className="font-medium">{policy.agreement}</span>
                        </label>
                        <FieldError path="policyAccepted" errors={errorsFor("policyAccepted")} />
                    </div>
                </FormSection>
            </div>

            {/* the summary sits beside the form on wide screens and after it on phones */}
            <aside className="card bg-teal-dark text-cream lg:sticky lg:top-28">
                <h2 className="mb-5 text-2xl leading-tight font-heading">Your registration</h2>
                <dl className="mb-6 space-y-3 text-base">
                    <SummaryRow label="Membership" value={values.membershipChoice ? AUDIENCE_LABELS[audienceFor(values.membershipChoice)] : null} />
                    <SummaryRow label="Option" value={values.ticketOption ? TICKET_OPTION_LABELS[values.ticketOption] : null} />
                    <SummaryRow label="Pricing" value={offer.isAvailable ? PRICE_TIER_LABELS[offer.tier] : null} />
                    <div className="flex items-baseline justify-between gap-4 border-t border-cream/15 pt-3">
                        <dt className="text-cream/70">Total</dt>
                        <dd className="text-2xl font-bold text-gold">{selectedPrice ?? "-"}</dd>
                    </div>
                </dl>

                <Outcome ref={outcomeRef} result={result} errors={errorsFor("form")} />

                <p className="mb-5 text-sm leading-relaxed text-cream/70">
                    You&apos;ll pay by card on Stripe&apos;s secure checkout page. Your registration is confirmed once
                    payment goes through.
                </p>
                <button
                    type="submit"
                    disabled={isPending || isRedirecting || !offer.isAvailable || notice !== null}
                    className="btn-pill btn-gold w-full disabled:pointer-events-none disabled:opacity-60"
                >
                    {submitLabel(isPending, isRedirecting)}
                </button>
            </aside>
        </form>
    );
};

/** The default `navigate`: a full page load, since Stripe Checkout is another site. */
const goTo = (url: string) => window.location.assign(url);

const submitLabel = (isPending: boolean, isRedirecting: boolean) => {
    if (isRedirecting) return "Taking you to payment…";
    if (isPending) return "Saving your registration…";
    return "Continue to payment";
};

const SummaryRow = ({ label, value }: { label: string; value: string | null }) => (
    <div className="flex items-baseline justify-between gap-4">
        <dt className="text-cream/70">{label}</dt>
        <dd className="text-right font-medium">{value ?? "-"}</dd>
    </div>
);

interface OutcomeProps {
    ref: Ref<HTMLDivElement>;
    result: CreateRegistrationResult;
    /** Errors on hidden fields, e.g. the tier. */
    errors: string[] | undefined;
}

/** The server's answer: on the way to payment, or why it was refused. Focused when it appears. */
const Outcome = ({ ref, result, errors }: OutcomeProps) => {
    const canReload = result.status === "error" && (result.error === "tier_changed" || result.error === "policy_changed");

    if (result.status === "redirect") {
        return (
            <div ref={ref} tabIndex={-1} role="status" className="mb-6 rounded-2xl bg-cream px-5 py-4 text-sm text-teal-dark outline-none">
                <p className="font-medium">Your registration is saved. Taking you to Stripe to pay…</p>
            </div>
        );
    }

    const message = result.status === "error" ? CREATE_REGISTRATION_ERROR_MESSAGES[result.error] : errors?.[0];
    const hasFieldErrors = result.status === "invalid";
    if (!message && !hasFieldErrors) return null;

    return (
        <div ref={ref} tabIndex={-1} role="alert" className="mb-6 rounded-2xl bg-gold px-5 py-4 text-sm text-teal-dark outline-none">
            <p className="font-medium">{message ?? "Some answers need fixing - they're marked in the form."}</p>
            {canReload && (
                <button type="button" onClick={() => window.location.reload()} className="mt-2 font-medium underline underline-offset-4">
                    Reload the page
                </button>
            )}
        </div>
    );
};
