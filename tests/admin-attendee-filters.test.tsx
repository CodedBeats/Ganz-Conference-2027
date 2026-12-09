import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";

// next/form needs the app router; a plain form is enough to read the fields
vi.mock("next/form", () => ({ default: (props: ComponentProps<"form">) => <form {...props} /> }));

import { DEFAULT_ATTENDEE_QUERY } from "../src/lib/registration/attendees";
import { AttendeeFilters } from "../src/components/admin/attendees/AttendeeFilters";

afterEach(cleanup);

describe("AttendeeFilters' test checkbox", () => {
    const checkbox = () => screen.getByRole<HTMLInputElement>("checkbox", { name: /Include test registrations/ });

    it("starts unticked, so the default list is real registrations only", () => {
        render(<AttendeeFilters query={DEFAULT_ATTENDEE_QUERY} />);
        expect(checkbox().checked).toBe(false);
        expect(screen.queryByRole("link", { name: "Clear filters" })).toBeNull();
    });

    it("is ticked when the URL includes them, and sends test=include", () => {
        render(<AttendeeFilters query={{ ...DEFAULT_ATTENDEE_QUERY, includeTest: true }} />);
        expect(checkbox().checked).toBe(true);
        expect(checkbox().name).toBe("test");
        expect(checkbox().value).toBe("include");
        expect(screen.getByRole("link", { name: "Clear filters" }).getAttribute("href")).toBe("/admin/attendees");
    });
});
