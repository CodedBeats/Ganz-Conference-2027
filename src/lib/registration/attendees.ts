/**
 * The admin attendee list (P2-20): its filters, sorting and paging as URL search params, the
 * name-or-email search filter, and how a row is shown.
 *
 * @remarks
 * Everything the list does lives in the URL, so a filtered view can be bookmarked or refreshed and
 * the filters work without JavaScript. Anything unrecognised in the URL falls back to the default,
 * never a guess. The list only ever reads the {@link ATTENDEE_COLUMNS} of `registrations`; dietary
 * and access answers (`registration_private_details`) are never part of it.
 *
 * Client-safe. The query itself is in `attendees.server.ts`.
 *
 * @module
 */
import type { Tables } from "@/types/database";
import { CHECKOUT_HOLD_GRACE_MINUTES, CHECKOUT_SESSION_MINUTES, EARLY_BIRD_TIMEZONE } from "./config";
import { formatCents, toCents, type Cents } from "./money";
import { AUDIENCES, PRICE_TIER_LABELS, TICKET_OPTIONS, type Audience, type MembershipChoice, type TicketOption } from "./options";
import { parseOneOf, type SearchParams } from "./params";
import { REGISTRATION_STATUS_LABELS, REGISTRATION_STATUSES, UNPAID_STATUSES, type RegistrationStatus } from "./status";

/** The attendee list's path. */
export const ATTENDEES_PATH = "/admin/attendees";

export const ATTENDEES_PAGE_SIZE = 25;

/** Longest search kept from the URL; anything longer is cut, not refused. */
export const ATTENDEE_SEARCH_MAX_LENGTH = 100;

// Filters -----------------------------------------------------------------------------------------

/**
 * The status filter: `paid` (the default) is everything except {@link UNPAID_STATUSES}, `coming`
 * is {@link COMING_STATUSES}, `all` includes people who never paid, and each status can be picked
 * on its own.
 */
export const ATTENDEE_STATUS_FILTERS = ["paid", "coming", "all", ...REGISTRATION_STATUSES] as const;
export type AttendeeStatusFilter = (typeof ATTENDEE_STATUS_FILTERS)[number];

export const ATTENDEE_STATUS_FILTER_LABELS = {
    paid: "Everyone who paid",
    coming: "Coming (paid, not refunded or cancelled)",
    all: "All, including unpaid",
    ...REGISTRATION_STATUS_LABELS,
} as const satisfies Record<AttendeeStatusFilter, string>;

/** The statuses the default view shows. */
export const PAID_LIST_STATUSES: readonly RegistrationStatus[] = REGISTRATION_STATUSES.filter(
    (status) => !UNPAID_STATUSES.some((unpaid) => unpaid === status),
);

/**
 * The people who are coming: paid, and not refunded, rejected or cancelled (P2-24d).
 *
 * @remarks
 * What the Summary page counts and exports. Mirrors the status list in the `attendee_summary` SQL
 * function and the paid statuses `registration_holds_place()` counts; `tests/db` checks they agree.
 */
export const COMING_STATUSES = ["confirmed", "awaiting_verification", "approved"] as const satisfies readonly RegistrationStatus[];

/**
 * The statuses a filter matches.
 *
 * @returns `null` for `all` (no status filter at all).
 */
export function statusesForFilter(filter: AttendeeStatusFilter): readonly RegistrationStatus[] | null {
    if (filter === "all") return null;
    if (filter === "paid") return PAID_LIST_STATUSES;
    if (filter === "coming") return COMING_STATUSES;
    return [filter];
}

/** The `test` param's one recognised value: include registrations made with a Stripe test key. */
export const INCLUDE_TEST_PARAM_VALUE = "include";

/** Shorter than the public labels, to fit a table cell. */
export const TICKET_OPTION_SHORT_LABELS = {
    conference_only: "Conference only",
    conference_workshop: "Conference + Workshop",
} as const satisfies Record<TicketOption, string>;

/** Labels for the member filter, which goes by the price paid: "Members" includes people joining GANZ. */
export const AUDIENCE_FILTER_LABELS = {
    member: "Members (and joining)",
    non_member: "Non-members",
} as const satisfies Record<Audience, string>;

export const MEMBERSHIP_SHORT_LABELS = {
    current_member: "Member",
    joining_member: "Joining GANZ",
    non_member: "Non-member",
} as const satisfies Record<MembershipChoice, string>;

/** What each status means, for the explainer on the attendees page. */
export const REGISTRATION_STATUS_DESCRIPTIONS = {
    pending_payment: `Filled in the form and went to the payment page, but hasn't paid yet. Their workshop place is held for about ${CHECKOUT_SESSION_MINUTES + CHECKOUT_HOLD_GRACE_MINUTES} minutes.`,
    confirmed: "A non-member who has paid. Nothing more to do.",
    awaiting_verification: "Paid the member price (as a member or someone joining GANZ). GANZ need to check their membership.",
    approved: "A member whose membership GANZ have checked and approved.",
    rejected: "A member whose membership couldn't be confirmed, and who didn't join GANZ or pay the difference in time. Their payment is being refunded; once Stripe confirms the refund they show as Refunded.",
    refunded: "Paid, then refunded in full.",
    abandoned: "Left the payment page without paying, or ran out of time. They aren't coming unless they register again.",
    cancelled: "Paid, then cancelled by GANZ.",
} as const satisfies Record<RegistrationStatus, string>;

/** Shown instead of "Membership not verified" while that registration's refund is on its way. */
export const REFUND_PROCESSING_LABEL = "Refund processing";

/**
 * Whether a rejected registration's refund hasn't been confirmed by Stripe yet.
 *
 * @remarks
 * Rejecting sends the refund; the `charge.refunded` webhook then moves the registration to
 * `refunded`. In between (usually seconds) it's `rejected` with less refunded than paid.
 */
export function isRefundProcessing(row: { status: RegistrationStatus; amount_paid_cents: number | null; refunded_amount_cents: number }): boolean {
    return row.status === "rejected" && row.refunded_amount_cents < (row.amount_paid_cents ?? 0);
}

/** The status as the admin pages show it: {@link REFUND_PROCESSING_LABEL} for a refund on its way. */
export function adminStatusLabel(row: { status: RegistrationStatus; amount_paid_cents: number | null; refunded_amount_cents: number }): string {
    return isRefundProcessing(row) ? REFUND_PROCESSING_LABEL : REGISTRATION_STATUS_LABELS[row.status];
}

// Sorting -----------------------------------------------------------------------------------------

/** The columns the list can be sorted by (each is a `registrations` column). */
export const ATTENDEE_SORT_KEYS = ["created_at", "full_name", "email", "amount_paid_cents", "status"] as const;
export type AttendeeSortKey = (typeof ATTENDEE_SORT_KEYS)[number];

export const SORT_DIRECTIONS = ["asc", "desc"] as const;
export type SortDirection = (typeof SORT_DIRECTIONS)[number];

/** The direction a column sorts in when first clicked: newest and largest first, names A to Z. */
export const DEFAULT_SORT_DIRECTION = {
    created_at: "desc",
    full_name: "asc",
    email: "asc",
    amount_paid_cents: "desc",
    status: "asc",
} as const satisfies Record<AttendeeSortKey, SortDirection>;

// The query ---------------------------------------------------------------------------------------

/** Everything the list shows, as read from (and written back to) the URL. */
export interface AttendeeQuery {
    status: AttendeeStatusFilter;
    ticketOption: TicketOption | null;
    audience: Audience | null;
    /** Trimmed; `""` for no search. */
    search: string;
    /**
     * Whether registrations made with a Stripe test key are included. Off by default: since go-live
     * they only come from staging, which shares the live database. Only `?test=include` turns it on.
     */
    includeTest: boolean;
    sort: AttendeeSortKey;
    direction: SortDirection;
    /** 1-based. */
    page: number;
}

export const DEFAULT_ATTENDEE_QUERY: AttendeeQuery = {
    status: "paid",
    ticketOption: null,
    audience: null,
    search: "",
    includeTest: false,
    sort: "created_at",
    direction: DEFAULT_SORT_DIRECTION.created_at,
    page: 1,
};

/** The search param each field is stored under. */
const PARAM = {
    status: "status",
    ticketOption: "option",
    audience: "audience",
    search: "q",
    includeTest: "test",
    sort: "sort",
    direction: "dir",
    page: "page",
} as const satisfies Record<keyof AttendeeQuery, string>;

/** Whether the `test` param brings test registrations in (anything else leaves them out). */
export function parseIncludeTest(raw: string | string[] | undefined): boolean {
    return raw === INCLUDE_TEST_PARAM_VALUE;
}

const PAGE_NUMBER = /^[1-9]\d{0,5}$/;

/** A single string param; a repeated param (an array) counts as missing. */
const single = (value: string | string[] | undefined): string | undefined => (typeof value === "string" ? value : undefined);

/**
 * Reads the list's query from the URL.
 *
 * @remarks
 * A sort without a direction uses that column's {@link DEFAULT_SORT_DIRECTION}. Whether `page` is
 * past the end is only known after the count, so the page handles that.
 */
export function parseAttendeeSearchParams(searchParams: SearchParams): AttendeeQuery {
    const sort = parseOneOf(ATTENDEE_SORT_KEYS, searchParams[PARAM.sort]) ?? DEFAULT_ATTENDEE_QUERY.sort;
    const page = single(searchParams[PARAM.page]);

    return {
        status: parseOneOf(ATTENDEE_STATUS_FILTERS, searchParams[PARAM.status]) ?? DEFAULT_ATTENDEE_QUERY.status,
        ticketOption: parseOneOf(TICKET_OPTIONS, searchParams[PARAM.ticketOption]) ?? null,
        audience: parseOneOf(AUDIENCES, searchParams[PARAM.audience]) ?? null,
        search: (single(searchParams[PARAM.search]) ?? "").trim().slice(0, ATTENDEE_SEARCH_MAX_LENGTH),
        includeTest: parseIncludeTest(searchParams[PARAM.includeTest]),
        sort,
        direction: parseOneOf(SORT_DIRECTIONS, searchParams[PARAM.direction]) ?? DEFAULT_SORT_DIRECTION[sort],
        page: page && PAGE_NUMBER.test(page) ? Number(page) : 1,
    };
}

/** Whether any filter or search changes the list from the default one (sorting and paging don't count). */
export function isFiltered(query: AttendeeQuery): boolean {
    return (
        query.status !== DEFAULT_ATTENDEE_QUERY.status ||
        query.ticketOption !== null ||
        query.audience !== null ||
        query.search !== "" ||
        query.includeTest
    );
}

/**
 * A link to the list with some of the query changed.
 *
 * @remarks
 * Changing anything but `page` goes back to page 1, since the old page number means nothing in the
 * new list. Values that are the default are left out, so the plain list is just `/admin/attendees`.
 */
export function attendeesHref(query: AttendeeQuery, changes: Partial<AttendeeQuery> = {}): string {
    const isOnlyPaging = Object.keys(changes).every((key) => key === "page");
    const next: AttendeeQuery = {
        ...query,
        ...(isOnlyPaging ? {} : { page: 1 }),
        ...changes,
    };

    const params = new URLSearchParams();
    if (next.status !== DEFAULT_ATTENDEE_QUERY.status) params.set(PARAM.status, next.status);
    if (next.ticketOption) params.set(PARAM.ticketOption, next.ticketOption);
    if (next.audience) params.set(PARAM.audience, next.audience);
    if (next.search) params.set(PARAM.search, next.search);
    if (next.includeTest) params.set(PARAM.includeTest, INCLUDE_TEST_PARAM_VALUE);
    if (next.sort !== DEFAULT_ATTENDEE_QUERY.sort) params.set(PARAM.sort, next.sort);
    if (next.direction !== DEFAULT_SORT_DIRECTION[next.sort]) params.set(PARAM.direction, next.direction);
    if (next.page > 1) params.set(PARAM.page, String(next.page));

    const search = params.toString();
    return search ? `${ATTENDEES_PATH}?${search}` : ATTENDEES_PATH;
}

/** The link for a column header: the same column flips direction, a new one starts at its default. */
export function sortHref(query: AttendeeQuery, sort: AttendeeSortKey): string {
    const direction: SortDirection =
        query.sort === sort ? (query.direction === "asc" ? "desc" : "asc") : DEFAULT_SORT_DIRECTION[sort];
    return attendeesHref(query, { sort, direction });
}

/** The param names the filter form's fields use (it also carries the sort in hidden fields). */
export const ATTENDEE_PARAM_NAMES = PARAM;

/** The number of pages for `total` rows (at least 1, so an empty list is "page 1 of 1"). */
export function pageCount(total: number): number {
    return Math.max(1, Math.ceil(total / ATTENDEES_PAGE_SIZE));
}

/** The 0-based, inclusive row range for a page, as `.range()` takes it. */
export function pageRange(page: number): { from: number; to: number } {
    const from = (page - 1) * ATTENDEES_PAGE_SIZE;
    return { from, to: from + ATTENDEES_PAGE_SIZE - 1 };
}

// Search ------------------------------------------------------------------------------------------

/** Escapes LIKE's wildcards, so a search for `50%` or `a_b` matches those characters literally. */
function escapeLike(text: string): string {
    return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** Quotes a value for a PostgREST filter, so commas, brackets and dots can't end it early. */
function quotePostgrestValue(value: string): string {
    return `"${value.replace(/["\\]/g, (character) => `\\${character}`)}"`;
}

/**
 * The PostgREST `or` filter for "name or email contains the search", case-insensitively.
 *
 * @remarks
 * The search is typed by an admin, but it still goes into a filter string, so it's escaped twice:
 * once for LIKE (`%`, `_`, `\`) and once as a quoted PostgREST value. `*` is dropped because
 * PostgREST treats it as a wildcard in LIKE patterns and nobody searches for a literal one.
 *
 * @returns `null` for an empty search (no filter).
 */
export function toSearchOrFilter(search: string): string | null {
    const term = search.replaceAll("*", "").trim();
    if (!term) return null;

    const pattern = quotePostgrestValue(`%${escapeLike(term)}%`);
    return `full_name.ilike.${pattern},email.ilike.${pattern}`;
}

// Rows ----------------------------------------------------------------------------------------------

/** The only `registrations` columns the list reads. Never personal details beyond name and email. */
export const ATTENDEE_COLUMNS =
    "id, full_name, email, ticket_option, membership_choice, audience, tier, amount_paid_cents, refunded_amount_cents, status, created_at, livemode";

export type AttendeeRow = Pick<
    Tables<"registrations">,
    | "id"
    | "full_name"
    | "email"
    | "ticket_option"
    | "membership_choice"
    | "audience"
    | "tier"
    | "amount_paid_cents"
    | "refunded_amount_cents"
    | "status"
    | "created_at"
    | "livemode"
>;

/** One attendee, ready to display. */
export interface AttendeeListItem {
    id: string;
    name: string;
    email: string;
    ticketLabel: string;
    membershipLabel: string;
    tierLabel: string;
    amountPaid: Cents | null;
    /** e.g. "$1,085", or "Not paid". */
    amountPaidText: string;
    /** e.g. "$200 refunded", or `null` when nothing was refunded. */
    refundedText: string | null;
    status: RegistrationStatus;
    statusLabel: string;
    /** e.g. "1 Dec 2026, 2:05 pm", in conference time. */
    registeredAt: string;
    registeredAtIso: string;
    /** Made with a Stripe test key: GANZ's preview before go-live, or staging since. */
    isTest: boolean;
    isAwaitingVerification: boolean;
}

const CONFERENCE_DATE_TIME = new Intl.DateTimeFormat("en-AU", {
    timeZone: EARLY_BIRD_TIMEZONE,
    dateStyle: "medium",
    timeStyle: "short",
});

/** A timestamp as the admin pages show it, e.g. "1 Dec 2026, 2:05 pm", in conference (Brisbane) time. */
export function formatConferenceDateTime(iso: string): string {
    return CONFERENCE_DATE_TIME.format(new Date(iso));
}

export function toAttendeeListItem(row: AttendeeRow): AttendeeListItem {
    const amountPaid = row.amount_paid_cents === null ? null : toCents(row.amount_paid_cents);
    const refunded = toCents(row.refunded_amount_cents);

    return {
        id: row.id,
        name: row.full_name,
        email: row.email,
        ticketLabel: TICKET_OPTION_SHORT_LABELS[row.ticket_option],
        membershipLabel: MEMBERSHIP_SHORT_LABELS[row.membership_choice],
        tierLabel: PRICE_TIER_LABELS[row.tier],
        amountPaid,
        amountPaidText: amountPaid === null ? "Not paid" : formatCents(amountPaid),
        refundedText: refunded > 0 ? `${formatCents(refunded)} refunded` : null,
        status: row.status,
        statusLabel: adminStatusLabel(row),
        registeredAt: formatConferenceDateTime(row.created_at),
        registeredAtIso: row.created_at,
        isTest: !row.livemode,
        isAwaitingVerification: row.status === "awaiting_verification",
    };
}
