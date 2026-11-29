import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ saveWorkshopCapacity: vi.fn() }));
vi.mock("@/lib/registration/actions", () => ({ saveWorkshopCapacity: mocks.saveWorkshopCapacity }));

import { WorkshopPlacesEditor } from "../src/components/admin/WorkshopPlacesEditor";

// 56 places, 12 taken
const renderEditor = () => render(<WorkshopPlacesEditor workshopCapacity={56} placesLeft={44} />);

const field = () => screen.getByLabelText("Places on sale");
const saveButton = () => screen.getByRole("button", { name: "Save places" });

describe("WorkshopPlacesEditor", () => {
    afterEach(() => {
        cleanup();
        mocks.saveWorkshopCapacity.mockReset();
    });

    it("shows the places taken and left, with nothing to save yet", () => {
        renderEditor();
        expect(screen.getByText("12 places taken")).toBeTruthy();
        expect(screen.getByText(/44 places left of 56/)).toBeTruthy();
        expect((field() as HTMLInputElement).value).toBe("56");
        expect(saveButton()).toHaveProperty("disabled", true);
    });

    it("refuses fewer places than are taken before anything is sent", () => {
        renderEditor();
        fireEvent.change(field(), { target: { value: "10" } });

        expect(screen.getByText("12 places are already taken, so it can't go below 12.")).toBeTruthy();
        expect(field().getAttribute("aria-invalid")).toBe("true");
        expect(saveButton()).toHaveProperty("disabled", true);
    });

    it("saves the new number", async () => {
        mocks.saveWorkshopCapacity.mockResolvedValue({ ok: true, changes: 1 });
        renderEditor();

        fireEvent.change(field(), { target: { value: "60" } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^Saved/));
        expect(mocks.saveWorkshopCapacity).toHaveBeenCalledWith({ capacity: "60" });
        // Nothing left to save once the transition finishes
        expect(await screen.findByRole("button", { name: "Save places" })).toHaveProperty("disabled", true);
    });

    it("shows the server's refusal", async () => {
        mocks.saveWorkshopCapacity.mockResolvedValue({
            ok: false,
            error: { message: "That's fewer places than people already hold.", hint: "Refresh the page.", code: null, codeMeaning: null },
        });
        renderEditor();

        fireEvent.change(field(), { target: { value: "12" } });
        fireEvent.click(saveButton());

        await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("fewer places than people already hold"));
    });
});
