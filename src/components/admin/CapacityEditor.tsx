"use client";

import { useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import type { HandledError } from "@/lib/errors";
import { saveCapacity } from "@/lib/registration/actions";
import { CAPACITY_MAX, checkCapacity, type CapacitySetting } from "@/lib/registration/pricingForm";

interface CapacityEditorProps {
    setting: CapacitySetting;
    capacity: number;
    /** Places held under this cap (paid, or in the middle of paying). */
    placesTaken: number;
    /** Places that can be sold right now; for the bundle this is also limited by the conference places left. */
    placesLeft: number;
}

type SaveStatus = { kind: "idle" } | { kind: "saved"; changes: number } | { kind: "error"; error: HandledError };

const INPUT_CLASS =
    "w-28 rounded-xl border border-teal-dark/15 bg-white px-3 py-2 text-right font-medium text-teal-dark outline-none focus:border-teal focus:ring-2 focus:ring-teal/30";

const COPY = {
    conference: {
        label: "Conference places on sale",
        description:
            "Shared by every ticket: Conference only and Conference + Workshop, members and non-members, Early Bird and Full. When these run out, all sales stop. Raising the number puts the new places on sale straight away.",
    },
    workshop: {
        label: "Conference + Workshop places on sale",
        description:
            "Shared by all four Conference + Workshop prices. Each one also uses a conference place, so the workshop can never sell more than the conference places left. Raising the number puts the new places on sale straight away, even if the workshop had sold out.",
    },
} as const satisfies Record<CapacitySetting, { label: string; description: string }>;

const placesText = (count: number) => `${count} ${count === 1 ? "place" : "places"}`;

/**
 * Admin -> Tickets: one places cap, either every conference ticket (P2-15c) or Conference + Workshop
 * (P2-15b).
 *
 * @remarks
 * Saved with {@link saveCapacity}, separately from the prices, so releasing places never re-saves a
 * half-edited price. The inline check uses the places taken when the page loaded; the database
 * re-counts under a lock, so a registration made meanwhile can still refuse the save.
 */
export const CapacityEditor = ({ setting, capacity, placesTaken, placesLeft }: CapacityEditorProps) => {
    const [savedCapacity, setSavedCapacity] = useState(capacity);
    const [text, setText] = useState(String(capacity));
    const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
    const [isPending, startTransition] = useTransition();

    const check = checkCapacity(text, placesTaken, CAPACITY_MAX[setting]);
    const isDirty = !check.ok || check.capacity !== savedCapacity;
    const canSave = check.ok && isDirty && !isPending;
    const inputId = `${setting}-capacity`;
    const errorId = `${setting}-capacity-error`;
    // never negative: a cap can't be saved below the places taken
    const leftUnderThisCap = capacity - placesTaken;

    const handleSave = () => {
        if (!check.ok || !canSave) return;
        const next = check.capacity;

        startTransition(async () => {
            const result = await saveCapacity({ setting, capacity: String(next) });
            if (!result.ok) {
                setStatus({ kind: "error", error: result.error });
                return;
            }
            setSavedCapacity(next);
            setStatus({ kind: "saved", changes: result.changes });
        });
    };

    return (
        <form
            onSubmit={(event) => {
                event.preventDefault();
                handleSave();
            }}
            className="space-y-4"
            noValidate
        >
            <p className="text-sm text-teal-dark/70">{COPY[setting].description}</p>

            <p className="text-sm">
                <span className="font-medium">{placesText(placesTaken)} taken</span>
                <span className="text-teal-dark/70">
                    {" "}
                    (paid, or in the middle of paying), {placesText(leftUnderThisCap)} left of {capacity}.
                </span>
                {placesLeft < leftUnderThisCap && (
                    <span className="mt-1 block font-medium text-red-700">
                        Only {placesText(placesLeft)} can be sold right now, because that&apos;s all the conference places left.
                    </span>
                )}
            </p>

            <div>
                <label htmlFor={inputId} className="mb-2 block font-medium">
                    {COPY[setting].label}
                </label>
                <div className="flex flex-wrap items-center gap-4">
                    <input
                        id={inputId}
                        inputMode="numeric"
                        autoComplete="off"
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value);
                            setStatus({ kind: "idle" });
                        }}
                        aria-invalid={!check.ok}
                        aria-describedby={check.ok ? undefined : errorId}
                        className={cn(INPUT_CLASS, !check.ok && "border-red-600 focus:ring-red-600/30")}
                    />
                    <button type="submit" disabled={!canSave} className="btn-pill btn-dark disabled:pointer-events-none disabled:opacity-50">
                        {isPending ? "Saving…" : "Save places"}
                    </button>
                    <SaveMessage status={status} isDirty={isDirty} />
                </div>
                {!check.ok && (
                    <p id={errorId} className="mt-1 px-2 text-sm text-red-700">
                        {check.message}
                    </p>
                )}
            </div>
        </form>
    );
};

const SaveMessage = ({ status, isDirty }: { status: SaveStatus; isDirty: boolean }) => {
    if (status.kind === "error") {
        return (
            <div role="alert" className="text-sm text-red-700">
                <p className="font-medium">{status.error.message}</p>
                {status.error.hint && <p>{status.error.hint}</p>}
            </div>
        );
    }
    if (status.kind === "saved") {
        return (
            <p role="status" className="text-sm text-teal-dark">
                {status.changes === 0 ? "Nothing had changed." : "Saved - the ticket cards and the form now use this number."}
            </p>
        );
    }
    return isDirty ? <p className="text-sm text-teal-dark/70">You have unsaved changes.</p> : null;
};
