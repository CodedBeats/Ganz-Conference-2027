"use client";

import { useState, useTransition } from "react";
import { cn } from "@/lib/utils";
import type { HandledError } from "@/lib/errors";
import { saveWorkshopCapacity } from "@/lib/registration/actions";
import { checkCapacity } from "@/lib/registration/pricingForm";

interface WorkshopPlacesEditorProps {
    workshopCapacity: number;
    placesLeft: number;
}

type SaveStatus = { kind: "idle" } | { kind: "saved"; changes: number } | { kind: "error"; error: HandledError };

const INPUT_CLASS =
    "w-28 rounded-xl border border-teal-dark/15 bg-white px-3 py-2 text-right font-medium text-teal-dark outline-none focus:border-teal focus:ring-2 focus:ring-teal/30";

const placesText = (count: number) => `${count} ${count === 1 ? "place" : "places"}`;

/**
 * Admin -> Tickets: the Conference + Workshop cap, shared by its four prices (P2-15b).
 *
 * @remarks
 * Saved with {@link saveWorkshopCapacity}, separately from the prices, so releasing places never
 * re-saves a half-edited price. The inline check uses the places taken when the page loaded; the
 * database re-counts under a lock, so a registration made meanwhile can still refuse the save.
 */
export const WorkshopPlacesEditor = ({ workshopCapacity, placesLeft }: WorkshopPlacesEditorProps) => {
    // places_left is never negative, and the cap can't be saved below the places taken, so this is exact
    const placesTaken = workshopCapacity - placesLeft;

    const [savedCapacity, setSavedCapacity] = useState(workshopCapacity);
    const [text, setText] = useState(String(workshopCapacity));
    const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
    const [isPending, startTransition] = useTransition();

    const check = checkCapacity(text, placesTaken);
    const isDirty = !check.ok || check.capacity !== savedCapacity;
    const canSave = check.ok && isDirty && !isPending;
    const errorId = "workshop-capacity-error";

    const handleSave = () => {
        if (!check.ok || !canSave) return;
        const capacity = check.capacity;

        startTransition(async () => {
            const result = await saveWorkshopCapacity({ capacity: String(capacity) });
            if (!result.ok) {
                setStatus({ kind: "error", error: result.error });
                return;
            }
            setSavedCapacity(capacity);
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
            <p className="text-sm text-teal-dark/70">
                Shared by all four Conference + Workshop prices (members and non-members, Early Bird and Full).
                Conference only has no limit. Raising the number puts the new places on sale straight away, even if the
                workshop had sold out.
            </p>

            <p className="text-sm">
                <span className="font-medium">{placesText(placesTaken)} taken</span>
                <span className="text-teal-dark/70">
                    {" "}
                    (paid, or in the middle of paying), {placesText(placesLeft)} left of {workshopCapacity}.
                </span>
            </p>

            <div>
                <label htmlFor="workshop-capacity" className="mb-2 block font-medium">
                    Places on sale
                </label>
                <div className="flex flex-wrap items-center gap-4">
                    <input
                        id="workshop-capacity"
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
