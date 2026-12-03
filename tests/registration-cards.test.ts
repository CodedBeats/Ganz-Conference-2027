import { describe, expect, it } from "vitest";
import { PRICE_TO_BE_CONFIRMED, toTicketCardPricing } from "../src/lib/registration/cards";
import { makePricing as pricing } from "./fixtures/pricing";

const memberWorkshop = { ticketOption: "conference_workshop", audience: "member" } as const;
const nonMemberConference = { ticketOption: "conference_only", audience: "non_member" } as const;

describe("toTicketCardPricing", () => {
    it("shows both tiers, marking Early Bird as current", () => {
        expect(toTicketCardPricing(nonMemberConference, pricing())).toEqual({
            rows: [
                { tier: "early_bird", label: "Early Bird", price: "$635", isCurrent: true, isClosed: false },
                { tier: "full", label: "Full Registration", price: "$735", isCurrent: false, isClosed: false },
            ],
            placesLeft: null,
            availability: "on_sale",
            registerHref: "/register?option=conference_only&audience=non_member",
        });
    });

    it("closes Early Bird once GANZ switch to Full", () => {
        const card = toTicketCardPricing(nonMemberConference, pricing({ currentTier: "full" }));
        expect(card?.rows.map(({ tier, isCurrent, isClosed }) => ({ tier, isCurrent, isClosed }))).toEqual([
            { tier: "early_bird", isCurrent: false, isClosed: true },
            { tier: "full", isCurrent: true, isClosed: false },
        ]);
    });

    it("shows the workshop places left, and only on workshop cards", () => {
        expect(toTicketCardPricing(memberWorkshop, pricing({ placesLeft: 3 }))).toMatchObject({
            placesLeft: 3,
            availability: "on_sale",
        });
        expect(toTicketCardPricing(nonMemberConference, pricing({ placesLeft: 0 }))).toMatchObject({
            placesLeft: null,
            availability: "on_sale",
        });
    });

    it("marks only the workshop as sold out when its own places are gone", () => {
        expect(toTicketCardPricing(memberWorkshop, pricing({ placesLeft: 0 }))).toMatchObject({
            placesLeft: null,
            availability: "sold_out",
        });
    });

    it("limits the workshop places to what's left of the conference", () => {
        expect(toTicketCardPricing(memberWorkshop, pricing({ placesLeft: 20, conferencePlacesLeft: 4 }))).toMatchObject({
            placesLeft: 4,
            availability: "on_sale",
        });
    });

    it("marks every card as sold out once the conference is full", () => {
        const full = pricing({ placesLeft: 20, conferencePlacesLeft: 0 });
        expect(toTicketCardPricing(memberWorkshop, full)).toMatchObject({ placesLeft: null, availability: "conference_sold_out" });
        expect(toTicketCardPricing(nonMemberConference, full)).toMatchObject({ availability: "conference_sold_out" });
    });

    it("marks every card as paused while sales are paused, even with places left", () => {
        const paused = pricing({ isSalesPaused: true });
        expect(toTicketCardPricing(memberWorkshop, paused)).toMatchObject({ placesLeft: null, availability: "paused" });
        expect(toTicketCardPricing(nonMemberConference, paused)).toMatchObject({ availability: "paused" });
    });

    it("shows 'To be confirmed' for a missing or inactive price", () => {
        const card = toTicketCardPricing(
            memberWorkshop,
            pricing({
                overrides: {
                    "conference_workshop:member:early_bird": null,
                    "conference_workshop:member:full": { is_active: false },
                },
            }),
        );
        expect(card?.rows.map((row) => row.price)).toEqual([PRICE_TO_BE_CONFIRMED, PRICE_TO_BE_CONFIRMED]);
    });

    it("still renders when the prices couldn't be loaded", () => {
        expect(toTicketCardPricing(memberWorkshop, { isAvailable: false })).toEqual({
            rows: [
                { tier: "early_bird", label: "Early Bird", price: PRICE_TO_BE_CONFIRMED, isCurrent: false, isClosed: false },
                { tier: "full", label: "Full Registration", price: PRICE_TO_BE_CONFIRMED, isCurrent: false, isClosed: false },
            ],
            placesLeft: null,
            availability: "on_sale",
            registerHref: "/register?option=conference_workshop&audience=member",
        });
    });

    it("returns null for a card that isn't linked to a ticket", () => {
        expect(toTicketCardPricing({ ticketOption: null, audience: null }, pricing())).toBeNull();
    });
});
