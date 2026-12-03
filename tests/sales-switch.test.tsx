import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ setSalesPaused: vi.fn() }));
vi.mock("@/lib/registration/actions", () => ({ setSalesPaused: mocks.setSalesPaused }));

import { SalesSwitch } from "../src/components/admin/SalesSwitch";

// hidden: true, since the open (modal) dialog hides the rest of the page from the accessibility tree
const status = () => screen.getAllByRole("status", { hidden: true })[0];

describe("SalesSwitch", () => {
    afterEach(() => {
        cleanup();
        mocks.setSalesPaused.mockReset();
    });

    it("pauses sales only after confirming", async () => {
        mocks.setSalesPaused.mockResolvedValue({ ok: true, changes: 1 });
        render(<SalesSwitch isPaused={false} />);
        expect(status().textContent).toContain("Ticket sales are on.");

        fireEvent.click(screen.getByRole("button", { name: "Pause all ticket sales" }));
        expect(mocks.setSalesPaused).not.toHaveBeenCalled();
        expect(screen.getByText(/can still finish paying/)).toBeTruthy();

        fireEvent.click(screen.getByRole("button", { name: "Pause sales" }));
        await waitFor(() => expect(status().textContent).toContain("Ticket sales are paused."));
        expect(mocks.setSalesPaused).toHaveBeenCalledWith({ paused: true });
        expect(screen.getByRole("button", { name: "Turn ticket sales back on" })).toBeTruthy();
    });

    it("turns sales back on", async () => {
        mocks.setSalesPaused.mockResolvedValue({ ok: true, changes: 1 });
        render(<SalesSwitch isPaused />);

        fireEvent.click(screen.getByRole("button", { name: "Turn ticket sales back on" }));
        fireEvent.click(screen.getByRole("button", { name: "Turn sales on" }));

        await waitFor(() => expect(status().textContent).toContain("Ticket sales are on."));
        expect(mocks.setSalesPaused).toHaveBeenCalledWith({ paused: false });
    });

    it("keeps the dialog open with the server's refusal, changing nothing", async () => {
        mocks.setSalesPaused.mockResolvedValue({
            ok: false,
            error: { message: "Your account doesn't have permission.", hint: "Sign in again.", code: null, codeMeaning: null },
        });
        render(<SalesSwitch isPaused={false} />);

        fireEvent.click(screen.getByRole("button", { name: "Pause all ticket sales" }));
        fireEvent.click(screen.getByRole("button", { name: "Pause sales" }));

        await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("doesn't have permission"));
        expect(status().textContent).toContain("Ticket sales are on.");
    });
});
