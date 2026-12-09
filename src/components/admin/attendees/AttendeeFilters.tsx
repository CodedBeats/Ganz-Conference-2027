"use client";

import Form from "next/form";
import Link from "next/link";
import type { ChangeEvent } from "react";
import {
    ATTENDEE_PARAM_NAMES,
    ATTENDEE_STATUS_FILTER_LABELS,
    ATTENDEE_STATUS_FILTERS,
    ATTENDEES_PATH,
    AUDIENCE_FILTER_LABELS,
    INCLUDE_TEST_PARAM_VALUE,
    isFiltered,
    TICKET_OPTION_SHORT_LABELS,
    type AttendeeQuery,
} from "@/lib/registration/attendees";
import { AUDIENCES, TICKET_OPTIONS } from "@/lib/registration/options";

const FIELD =
    "w-full rounded-xl border border-teal-dark/15 bg-white px-3 py-2 text-sm text-teal-dark outline-none focus:border-teal focus:ring-2 focus:ring-teal/30";
const LABEL = "mb-1 block text-xs font-medium text-teal-dark/70";

/**
 * The attendee list's filters and search, as a GET form.
 *
 * @remarks
 * `next/form` turns the submit into a client-side navigation to `/admin/attendees?...`, so the page
 * re-renders on the server with the new search params. Without JavaScript it's a normal GET form.
 * Changing a dropdown or the test checkbox submits straight away; the search waits for Enter or the
 * button. The current sort rides along in hidden fields, and the page number is left out, so a new
 * filter starts at page 1.
 */
export const AttendeeFilters = ({ query }: { query: AttendeeQuery }) => {
    const submitOnChange = (event: ChangeEvent<HTMLSelectElement | HTMLInputElement>) => event.currentTarget.form?.requestSubmit();
    // Remount the fields when the URL changes (e.g. "Clear filters"), so their defaultValues show the
    // new query. The key goes on a wrapper: next/form doesn't support one on a string-action Form.
    const fieldsKey = JSON.stringify(query);

    return (
        <div key={fieldsKey}>
            <Form
                action={ATTENDEES_PATH}
                scroll={false}
                className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1.5fr_auto] lg:items-end"
            >
                <div>
                    <label htmlFor="attendee-status" className={LABEL}>
                        Status
                    </label>
                    <select
                        id="attendee-status"
                        name={ATTENDEE_PARAM_NAMES.status}
                        defaultValue={query.status}
                        onChange={submitOnChange}
                        className={FIELD}
                    >
                        {ATTENDEE_STATUS_FILTERS.map((filter) => (
                            <option key={filter} value={filter}>
                                {ATTENDEE_STATUS_FILTER_LABELS[filter]}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label htmlFor="attendee-option" className={LABEL}>
                        Ticket
                    </label>
                    <select
                        id="attendee-option"
                        name={ATTENDEE_PARAM_NAMES.ticketOption}
                        defaultValue={query.ticketOption ?? ""}
                        onChange={submitOnChange}
                        className={FIELD}
                    >
                        <option value="">Any ticket</option>
                        {TICKET_OPTIONS.map((option) => (
                            <option key={option} value={option}>
                                {TICKET_OPTION_SHORT_LABELS[option]}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label htmlFor="attendee-audience" className={LABEL}>
                        Member / non-member
                    </label>
                    <select
                        id="attendee-audience"
                        name={ATTENDEE_PARAM_NAMES.audience}
                        defaultValue={query.audience ?? ""}
                        onChange={submitOnChange}
                        className={FIELD}
                    >
                        <option value="">Everyone</option>
                        {AUDIENCES.map((audience) => (
                            <option key={audience} value={audience}>
                                {AUDIENCE_FILTER_LABELS[audience]}
                            </option>
                        ))}
                    </select>
                </div>

                <div>
                    <label htmlFor="attendee-search" className={LABEL}>
                        Search name or email
                    </label>
                    <input
                        id="attendee-search"
                        type="search"
                        name={ATTENDEE_PARAM_NAMES.search}
                        defaultValue={query.search}
                        autoComplete="off"
                        placeholder="e.g. Sam or @example.com"
                        className={FIELD}
                    />
                </div>

                <input type="hidden" name={ATTENDEE_PARAM_NAMES.sort} value={query.sort} />
                <input type="hidden" name={ATTENDEE_PARAM_NAMES.direction} value={query.direction} />

                <div className="flex items-center gap-4">
                    <button type="submit" className="btn-pill btn-dark px-5 py-2.5">
                        Search
                    </button>
                    {isFiltered(query) && (
                        <Link
                            href={ATTENDEES_PATH}
                            scroll={false}
                            className="text-sm whitespace-nowrap text-teal underline-offset-4 hover:underline"
                        >
                            Clear filters
                        </Link>
                    )}
                </div>

                {/* unchecked sends nothing, which is the default (real registrations only) */}
                <label className="flex items-center gap-2 text-sm text-teal-dark/80 sm:col-span-2 lg:col-span-5">
                    <input
                        type="checkbox"
                        name={ATTENDEE_PARAM_NAMES.includeTest}
                        value={INCLUDE_TEST_PARAM_VALUE}
                        defaultChecked={query.includeTest}
                        onChange={submitOnChange}
                        className="size-4 accent-teal"
                    />
                    Include test registrations (made on the staging site with Stripe test cards)
                </label>
            </Form>
        </div>
    );
};
