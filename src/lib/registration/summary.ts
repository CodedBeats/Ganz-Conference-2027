/**
 * The admin Summary page (P2-24d): the grouped counts GANZ see at a glance, and the export lists
 * that live with them.
 *
 * @remarks
 * The counts come from the `attendee_summary` SQL function (admins only), which counts the people
 * who are coming (`COMING_STATUSES` in `attendees.ts`) and returns one row per (category, value). This module
 * turns those rows into cards: every option is listed, with 0 when nobody picked it, so a missing
 * row and a zero look the same. Free-text answers are never counted, except pronouns, which the
 * function sorts into the form's choices plus "other" without returning the text.
 *
 * Client-safe. The read is in `summary.server.ts`.
 *
 * @module
 */
import {
    DEFAULT_ATTENDEE_QUERY,
    EXCLUDE_TEST_PARAM_VALUE,
    MEMBERSHIP_SHORT_LABELS,
    parseIncludeTest,
    TICKET_OPTION_SHORT_LABELS,
    type AttendeeQuery,
} from "./attendees";
import {
    DIETARY_REQUIREMENT_LABELS,
    DIETARY_REQUIREMENTS,
    GESTALT_CONNECTION_LABELS,
    GESTALT_CONNECTIONS,
    HEARD_ABOUT_LABELS,
    HEARD_ABOUT_OPTIONS,
    MEMBERSHIP_CHOICES,
    PRICE_TIER_LABELS,
    PRICE_TIERS,
    PRONOUN_OPTIONS,
    PRONOUN_OTHER,
    TICKET_OPTIONS,
    type TicketOption,
} from "./options";
import { parseOneOf, type SearchParams } from "./params";

/** The Summary page's path. */
export const SUMMARY_PATH = "/admin/summary";

/** The search param for the test toggle (the same one the attendee list and the export read). */
const TEST_PARAM = "test";

// The page's query ------------------------------------------------------------------------------

/** What the Summary page shows, as read from (and written back to) the URL. */
export interface SummaryQuery {
    /** Whether test registrations count (the default, since every registration is a test one until go-live). */
    includeTest: boolean;
}

export function parseSummarySearchParams(searchParams: SearchParams): SummaryQuery {
    return { includeTest: parseIncludeTest(searchParams[TEST_PARAM]) };
}

/** A link to the Summary page; the default view is just `/admin/summary`. */
export function summaryHref(query: SummaryQuery): string {
    return query.includeTest ? SUMMARY_PATH : `${SUMMARY_PATH}?${TEST_PARAM}=${EXCLUDE_TEST_PARAM_VALUE}`;
}

// The counts -----------------------------------------------------------------------------------

/** The categories `attendee_summary` returns (its `category` column). */
export const SUMMARY_CATEGORIES = ["ticket_option", "tier", "membership_choice", "pronouns", "connection_to_gestalt", "heard_about", "dietary"] as const;
export type SummaryCategory = (typeof SUMMARY_CATEGORIES)[number];

/** One row from `attendee_summary`. `value` is `null` for no answer. */
export interface AttendeeSummaryRow {
    category: string;
    value: string | null;
    attendees: number;
}

interface CategoryOptions {
    options: readonly { value: string; label: string }[];
    /** The label for a `null` value, shown only when someone has it. */
    missingLabel: string;
}

const optionsOf = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
    values.map((value) => ({ value, label: labels[value] }));

/** The options each category lists, in the form's order. */
const CATEGORY_OPTIONS = {
    ticket_option: { options: optionsOf(TICKET_OPTIONS, TICKET_OPTION_SHORT_LABELS), missingLabel: "Not recorded" },
    tier: { options: optionsOf(PRICE_TIERS, PRICE_TIER_LABELS), missingLabel: "Not recorded" },
    membership_choice: { options: optionsOf(MEMBERSHIP_CHOICES, MEMBERSHIP_SHORT_LABELS), missingLabel: "Not recorded" },
    // Free text in the DB, sorted into these by `attendee_summary`; anything typed counts as other
    pronouns: {
        options: [...PRONOUN_OPTIONS.map((value) => ({ value, label: value })), { value: PRONOUN_OTHER, label: "Other" }],
        missingLabel: "Not answered",
    },
    connection_to_gestalt: { options: optionsOf(GESTALT_CONNECTIONS, GESTALT_CONNECTION_LABELS), missingLabel: "Not answered" },
    heard_about: { options: optionsOf(HEARD_ABOUT_OPTIONS, HEARD_ABOUT_LABELS), missingLabel: "Not answered" },
    // No private details on record: deleted after the conference
    dietary: { options: optionsOf(DIETARY_REQUIREMENTS, DIETARY_REQUIREMENT_LABELS), missingLabel: "No answer on record" },
} as const satisfies Record<SummaryCategory, CategoryOptions>;

/** How the categories are grouped into cards, in the order the page shows them. */
const CARD_LAYOUT: readonly { id: string; title: string; note: string | null; groups: readonly { heading: string | null; category: SummaryCategory }[] }[] = [
    {
        id: "tickets",
        title: "Tickets",
        note: null,
        groups: [
            { heading: "Ticket", category: "ticket_option" },
            { heading: "Price tier", category: "tier" },
            { heading: "Membership", category: "membership_choice" },
        ],
    },
    {
        id: "pronouns",
        title: "Pronouns",
        note: "Other means they typed their own. Each person's is on their attendee page and in the CSV.",
        groups: [{ heading: null, category: "pronouns" }],
    },
    { id: "heard-about", title: "How they heard about the conference", note: null, groups: [{ heading: null, category: "heard_about" }] },
    { id: "connection", title: "Connection to Gestalt", note: null, groups: [{ heading: null, category: "connection_to_gestalt" }] },
    {
        id: "dietary",
        title: "Dietary requirements",
        note: "People can pick more than one, so these add up to more than the number of attendees. Any details they typed are on each attendee's own page.",
        groups: [{ heading: null, category: "dietary" }],
    },
];

export interface SummaryItem {
    label: string;
    count: number;
}

export interface SummaryGroup {
    heading: string | null;
    items: SummaryItem[];
}

export interface SummaryCard {
    id: string;
    title: string;
    note: string | null;
    groups: SummaryGroup[];
}

export interface AttendeeSummary {
    /** How many people are coming (the ticket counts' sum). */
    total: number;
    cards: SummaryCard[];
}

/**
 * Turns `attendee_summary`'s rows into the page's cards.
 *
 * @remarks
 * Every option is listed in the form's order, with 0 when nobody picked it. The "no answer" row is
 * added only when someone has it. A category or value this code doesn't know (e.g. a new enum value
 * before its label is added) is skipped rather than guessed.
 */
export function toAttendeeSummary(rows: readonly AttendeeSummaryRow[]): AttendeeSummary {
    const counts = new Map<SummaryCategory, Map<string | null, number>>();
    for (const row of rows) {
        const category = parseOneOf(SUMMARY_CATEGORIES, row.category);
        if (!category) continue;
        const isKnownValue = row.value === null || CATEGORY_OPTIONS[category].options.some((option) => option.value === row.value);
        if (!isKnownValue) continue;

        const byValue = counts.get(category) ?? new Map<string | null, number>();
        byValue.set(row.value, (byValue.get(row.value) ?? 0) + row.attendees);
        counts.set(category, byValue);
    }

    const groupItems = (category: SummaryCategory): SummaryItem[] => {
        const byValue = counts.get(category);
        const { options, missingLabel } = CATEGORY_OPTIONS[category];
        const items = options.map((option) => ({ label: option.label, count: byValue?.get(option.value) ?? 0 }));
        const missing = byValue?.get(null) ?? 0;
        return missing > 0 ? [...items, { label: missingLabel, count: missing }] : items;
    };

    const total = [...(counts.get("ticket_option")?.values() ?? [])].reduce((sum, count) => sum + count, 0);

    return {
        total,
        cards: CARD_LAYOUT.map((card) => ({
            id: card.id,
            title: card.title,
            note: card.note,
            groups: card.groups.map((group) => ({ heading: group.heading, items: groupItems(group.category) })),
        })),
    };
}

// The export lists -----------------------------------------------------------------------------

export interface SummaryExportList {
    id: string;
    label: string;
    /** `null` for everyone. */
    ticketOption: TicketOption | null;
}

/** One export per MailChimp list Michelle keeps (one per ticket), plus everyone together. */
export const SUMMARY_EXPORT_LISTS: readonly SummaryExportList[] = [
    { id: "everyone", label: "Everyone", ticketOption: null },
    ...TICKET_OPTIONS.map((option) => ({ id: option, label: TICKET_OPTION_SHORT_LABELS[option], ticketOption: option })),
];

/**
 * The attendee query behind an export list: the people who are coming (`COMING_STATUSES` in `attendees.ts`),
 * for one ticket or everyone, sorted by name (for the register and name badges).
 */
export function summaryExportQuery(ticketOption: TicketOption | null, includeTest: boolean): AttendeeQuery {
    return {
        ...DEFAULT_ATTENDEE_QUERY,
        status: "coming",
        ticketOption,
        includeTest,
        sort: "full_name",
        direction: "asc",
    };
}
