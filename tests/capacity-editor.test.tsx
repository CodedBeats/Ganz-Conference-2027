import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ saveCapacity: vi.fn() }));
vi.mock("@/lib/registration/actions", () => ({ saveCapacity: mocks.saveCapacity }));

import { CapacityEditor } from "../src/components/admin/CapacityEditor";
import { CONFERENCE_CAPACITY_MAX } from "../src/lib/registration/config";

// 56 places, 12 taken, all 44 of them sellable
const renderWorkshop = (placesLeft = 44) =>
    render(<CapacityEditor setting="workshop" capacity={56} placesTaken={12} placesLeft={placesLeft} />);

const workshopField = () => screen.getByLabelText("Conference + Workshop places on sale");
const saveButton = () => screen.getByRole("button", { name: "Save places" });

describe("CapacityEditor", () => {
    afterEach(() => {
        cleanup();
        mocks.saveCapacity.mockReset();
    });

    it("shows the places taken and left, with nothing to save yet", () => {
        renderWorkshop();
        expect(screen.getByText("12 places taken")).toBeTruthy();
        expect(screen.getByText(/44 places left of 56/)).toBeTruthy();
        expect(screen.queryByText(/can be sold right now/)).toBeNull();
        expect((workshopField() as HTMLInputElement).value).toBe("56");
        expect(saveButton()).toHaveProperty("disabled", true);
    });

    it("says when the conference places left are what limits the workshop", () => {
        renderWorkshop(5);
        expect(screen.getByText(/Only 5 places can be sold right now/)).toBeTruthy();
    });

    it("refuses fewer places than are taken before anything is sent", () => {
        renderWorkshop();
        fireEvent.change(workshopField(), { target: { value: "10" } });

        expect(screen.getByText("12 places are already taken, so it can't go below 12.")).toBeTruthy();
        expect(workshopField().getAttribute("aria-invalid")).toBe("true");
        expect(saveButton()).toHaveProperty("disabled", true);
    });

    it("saves the new number for its own cap", async () => {
        mocks.saveCapacity.mockResolvedValue({ ok: true, changes: 1 });
        renderWorkshop();

        fireEvent.change(workshopField(), { target: { value: "60" } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^Saved/));
        expect(mocks.saveCapacity).toHaveBeenCalledWith({ setting: "workshop", capacity: "60" });
        // Nothing left to save once the transition finishes
        expect(await screen.findByRole("button", { name: "Save places" })).toHaveProperty("disabled", true);
    });

    it("uses the conference cap's own label and maximum", async () => {
        mocks.saveCapacity.mockResolvedValue({ ok: true, changes: 1 });
        render(<CapacityEditor setting="conference" capacity={182} placesTaken={140} placesLeft={42} />);
        const field = screen.getByLabelText("Conference places on sale");

        fireEvent.change(field, { target: { value: String(CONFERENCE_CAPACITY_MAX + 1) } });
        expect(screen.getByText(`The most this can be set to is ${CONFERENCE_CAPACITY_MAX}.`)).toBeTruthy();

        fireEvent.change(field, { target: { value: "190" } });
        fireEvent.click(saveButton());
        await waitFor(() => expect(mocks.saveCapacity).toHaveBeenCalledWith({ setting: "conference", capacity: "190" }));
    });

    it("shows the server's refusal", async () => {
        mocks.saveCapacity.mockResolvedValue({
            ok: false,
            error: { message: "That's fewer places than people already hold.", hint: "Refresh the page.", code: null, codeMeaning: null },
        });
        renderWorkshop();

        fireEvent.change(workshopField(), { target: { value: "12" } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("fewer places than people already hold"));
    });
});
