/**
 * Fixed registration settings that live in code rather than the database.
 *
 * @remarks
 * Client-safe. Anything GANZ can change from the dashboard belongs in `registration_settings`
 * or `ticket_prices` instead.
 *
 * @module
 */

/**
 * The time zone dates such as the Early Bird close are read in.
 *
 * @remarks
 * The conference is in Queensland, which has no daylight saving, so the close is a fixed instant.
 */
export const EARLY_BIRD_TIMEZONE = "Australia/Brisbane";

/**
 * Where people join GANZ before registering at the member price (opens in a new tab).
 *
 * @remarks
 * Suggested by Zoë, not yet formally confirmed. The conference site never takes membership payments.
 */
export const JOIN_GANZ_URL = "https://www.ganz.org.au/product-category/membership-options/";

/**
 * How long GANZ take to verify a membership, shown on the form and in emails.
 *
 * @remarks
 * Zoë suggested 24 to 48 hours; not yet confirmed by Michelle. Change it here only.
 */
export const APPROVAL_TURNAROUND = { businessDays: 2, label: "2 business days" } as const;

/**
 * How long someone whose membership couldn't be confirmed has to join GANZ or pay the difference
 * (P2-03 item 1, Michelle 30 Nov). Shown on the form and the admin page.
 */
export const MEMBERSHIP_FOLLOWUP_HOURS = 24;

/**
 * How long a "pay the difference" link stays open, in minutes.
 *
 * @remarks
 * Stripe allows a Checkout Session to live at most 24 hours from when it's created. Five minutes
 * short of that leaves room for our clock and Stripe's to disagree slightly. The link's expiry is
 * the deadline GANZ see on the admin page.
 */
export const DIFFERENCE_LINK_MINUTES = MEMBERSHIP_FOLLOWUP_HOURS * 60 - 5;

/**
 * Shown to members: what happens if GANZ can't confirm their membership.
 *
 * @remarks
 * P2-03 item 1, answered by Michelle (30 Nov): GANZ get in touch, and the person has
 * {@link MEMBERSHIP_FOLLOWUP_HOURS} hours to join GANZ or pay the difference to the non-member
 * price; otherwise the registration is refunded. "Pay the full rate" is read as paying the
 * difference (to confirm with GANZ). It doesn't promise a full refund of fees, since Stripe keeps
 * its fees.
 */
export const MEMBERSHIP_CHECK_FAILED_NOTE = `If GANZ can't confirm your membership, they'll contact you. You'll then have ${MEMBERSHIP_FOLLOWUP_HOURS} hours to join GANZ or pay the difference to the non-member price. If you don't do either, your registration will be refunded.`;

/**
 * Marks our Checkout Sessions and payment intents in Stripe's metadata.
 *
 * @remarks
 * GANZ's Stripe account is shared with their WooCommerce shop, so the webhook ignores any event
 * that doesn't carry this.
 */
export const STRIPE_SOURCE = "ganz-conference-2027";

/**
 * How long a Checkout Session lives. Mirrors `interval '35 minutes'` in `create_pending_registration`.
 *
 * @remarks
 * Stripe needs at least 30 minutes between session creation and `expires_at`; the extra 5 covers
 * the time between creating the registration and creating the session.
 */
export const CHECKOUT_SESSION_MINUTES = 35;

/**
 * A repeat submission reuses an open registration only while its Checkout Session has at least this
 * long left. Mirrors `interval '10 minutes'` in `create_pending_registration`.
 *
 * @remarks
 * Closer to expiry than this, the person gets a fresh registration and session rather than one that
 * would expire while they're typing their card number.
 */
export const CHECKOUT_REUSE_MIN_MINUTES = 10;

/**
 * How Checkout treats tax. This is P2-03 item 8, and nothing else in the code knows about it.
 *
 * @remarks
 * GANZ is not registered for GST (Tegan, via Michelle 30 Nov), so no GST is charged and nothing may
 * say a price "includes GST". No Stripe Tax and no Stripe invoices: GANZ send their own receipt
 * (P2-19b) alongside Stripe's. If Stripe invoices are ever wanted, set `createInvoice: true`
 * (Stripe charges Invoicing fees for these, and the invoice template is an account-wide setting).
 */
export const CHECKOUT_TAX = {
    isGstRegistered: false,
    createInvoice: false,
    /** Shown in the Checkout line item. */
    note: "No GST applies: GANZ is not registered for GST.",
} as const;

/**
 * How long after its session expires a pending registration still holds a workshop place.
 * Mirrors `interval '15 minutes'` in `registration_holds_place()`.
 *
 * @remarks
 * Covers a payment that completes right at expiry. The `checkout.session.expired` webhook moves
 * the registration to `abandoned`, which releases the place immediately, so this is only a fallback.
 */
export const CHECKOUT_HOLD_GRACE_MINUTES = 15;

/**
 * The most Conference + Workshop places the admin control accepts. Mirrors the `200` in
 * `save_workshop_capacity()`.
 *
 * @remarks
 * A sanity limit against typos, not the venue's size: GANZ haven't said whether 60 (56 on sale
 * plus 4 held, Michelle 25 Nov) is a hard ceiling, so that's left to them.
 */
export const WORKSHOP_CAPACITY_MAX = 200;

/**
 * The most conference places (every ticket) the admin control accepts. Mirrors the `500` in
 * `save_conference_capacity()`.
 *
 * @remarks
 * A sanity limit against typos. The cap itself is 182 (Michelle, 30 Nov: the venue's 202 minus 20
 * complimentary tickets), set in Admin -> Tickets.
 */
export const CONFERENCE_CAPACITY_MAX = 500;

/**
 * Shown on the ticket cards and `/register` while GANZ have paused ticket sales
 * (`registration_settings.sales_paused`, P2-15c).
 */
export const SALES_PAUSED_MESSAGE =
    "Ticket sales are paused for the moment. Please check back soon, or contact GANZ if you have any questions.";

/**
 * GANZ's details, as they appear in the footer of every registration email.
 *
 * @remarks
 * Copied from GANZ's own webinar receipt (`public/design/ganz_example-receipt.html`).
 */
export const GANZ_ORGANISATION = {
    name: "Gestalt Australia & New Zealand",
    shortName: "GANZ",
    postalAddress: "PO Box 398, Fairfield VIC 3078, Australia",
    website: "https://www.ganz.org.au/",
    websiteLabel: "www.ganz.org.au",
    contactEmail: "contact@ganz.org.au",
    abn: "38 322 108 159",
} as const;

/**
 * GANZ's tax receipt (P2-19b): the parts still to confirm with GANZ, in one place.
 *
 * @remarks
 * Defaults until GANZ answer (Michelle, 30 Nov; the layout follows their webinar receipt):
 * - GST: GANZ isn't registered for GST (Tegan), so the receipt says none was charged.
 * - Numbering: the registration's reference, shortened ({@link receiptNumber} in `receipt.ts`),
 *   with `-D` for a paid difference. GANZ may want their own sequence.
 * - Refunds: no credit note; the "refund processed" email is the record.
 * - Timing: sent automatically on every payment (members on payment, not on approval).
 * It never mentions tax deductions.
 */
export const GANZ_RECEIPT_DETAILS = {
    title: "Tax Receipt",
    receivedBy: `${GANZ_ORGANISATION.name} (${GANZ_ORGANISATION.shortName})`,
    gstNote: "GANZ is not registered for GST, so no GST has been charged.",
    numberPrefix: "GANZ27-",
    differenceSuffix: "-D",
    thanks: "Thank you for your registration with GANZ.",
} as const;

/** The summary shown at the top of `/register` (dates corrected per the 10 Nov update). */
export const REGISTER_EVENT_DETAILS = {
    conference: "Conference: Friday 25 - Sunday 27 June 2027",
    workshop: "Pre-conference workshop: Tuesday 22 - Wednesday 23 June 2027",
    venue: "The University of Queensland, St Lucia, Brisbane QLD",
} as const;

/**
 * Shown to people choosing "I'd like to join GANZ".
 *
 * @remarks
 * Draft wording, to be confirmed with Michelle. The $50 student option is gone (Michelle, 6 Nov);
 * only Australian Gestalt students join for free (council, via Zoë, 7 Nov).
 */
export const JOIN_GANZ_NOTE = "Australian Gestalt students can join GANZ for free.";
