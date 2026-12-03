import { describe, expect, it } from "vitest";
import { APPROVAL_TURNAROUND, GANZ_ORGANISATION, GANZ_RECEIPT_DETAILS, JOIN_GANZ_URL } from "../src/lib/registration/config";
import { EMAIL_TEMPLATES } from "../src/lib/registration/emails";
import { escapeHtml, html } from "../src/lib/registration/emailTemplates/html";
import { DIFFERENCE_RECEIPT_PREVIEW, EMAIL_PREVIEW_ORDER, emailPreviewContent } from "../src/lib/registration/emailTemplates/previews";
import { formatEmailDateTime, renderEmail, type EmailContent } from "../src/lib/registration/emailTemplates/templates";

const ORIGIN = "https://ganz.example";
const NOW = new Date("2027-01-12T00:00:00Z");
const samples = emailPreviewContent(NOW);

const testVersion = (content: EmailContent): EmailContent => ({ ...content, registration: { ...content.registration, livemode: false } });

describe("html", () => {
    it("escapes interpolated text but keeps nested fragments", () => {
        const name = `<script>alert("x")</script> & Co`;
        expect(html`<p>${name}</p>`.value).toBe("<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; Co</p>");
        expect(html`<div>${html`<b>${"a<b"}</b>`}</div>`.value).toBe("<div><b>a&lt;b</b></div>");
        expect(html`${null}${undefined}${false}${["a", "<"]}`.value).toBe("a&lt;");
        expect(escapeHtml(`'`)).toBe("&#39;");
    });
});

describe("renderEmail", () => {
    it("has a preview for every template, in the page's order", () => {
        expect([...EMAIL_PREVIEW_ORDER].sort()).toEqual([...EMAIL_TEMPLATES].sort());
    });

    it.each(EMAIL_PREVIEW_ORDER)("renders %s in HTML and plain text, with GANZ's details", (template) => {
        const email = renderEmail(samples[template], ORIGIN);
        expect(email.subject.length).toBeGreaterThan(10);
        expect(email.html).toMatch(/^<!doctype html>/);
        expect(email.html).toContain(`${ORIGIN}/design/logo/GANZLogo_FullColour.png`);
        expect(email.html).toContain(GANZ_ORGANISATION.abn);
        expect(email.text).toContain(GANZ_ORGANISATION.abn);
        expect(email.text).toContain(samples[template].registration.fullName.split(" ")[0]);
        expect(`${email.html} ${email.text}`).not.toMatch(/undefined|null|NaN|\[object/);
        expect(email.subject).not.toContain("[TEST]");
    });

    it("marks every email about a test registration", () => {
        for (const template of EMAIL_TEMPLATES) {
            const email = renderEmail(testVersion(samples[template]), ORIGIN);
            expect(email.subject).toMatch(/^\[TEST\] /);
            expect(email.html).toContain("This is a test registration");
            expect(email.text).toContain("This is a test registration");
        }
    });

    it("escapes the attendee's name and GANZ's note", () => {
        const content = samples.membership_not_verified;
        const email = renderEmail(
            { ...content, registration: { ...content.registration, fullName: "<b>Sam</b> Taylor" }, reason: "Check <i>this</i>\nthen that" },
            ORIGIN,
        );
        expect(email.html).not.toContain("<b>Sam</b>");
        expect(email.html).toContain("&lt;b&gt;Sam&lt;/b&gt;");
        expect(email.html).toContain("Check &lt;i&gt;this&lt;/i&gt;<br>then that");
        expect(email.text).toContain("Check <i>this</i>\nthen that");
    });

    it("tells members how long the check takes", () => {
        const email = renderEmail(samples.member_payment_received, ORIGIN);
        expect(email.text).toContain(APPROVAL_TURNAROUND.label);
    });

    it("gives the difference link, the amount, the deadline and the join option", () => {
        const content = samples.membership_difference_requested;
        const email = renderEmail(content, ORIGIN);
        expect(email.html).toContain('href="https://checkout.stripe.com/c/pay/cs_test_example"');
        expect(email.text).toContain("Pay the difference ($150)");
        expect(email.text).toContain("$635");
        expect(email.text).toContain(formatEmailDateTime("2027-01-13T00:00:00.000Z"));
        expect(email.html).toContain(JOIN_GANZ_URL);
        expect(email.text).toMatch(/refunded/);
    });

    it("leaves the rejection note out when GANZ didn't write one", () => {
        const email = renderEmail({ ...samples.membership_not_verified, reason: null }, ORIGIN);
        expect(email.text).not.toContain("A note from GANZ");
        expect(email.text).toContain("$485 AUD");
    });

    it("links GANZ's alert to the attendee's admin page, with no sign-off", () => {
        const email = renderEmail(samples.admin_new_registration_alert, ORIGIN);
        expect(email.html).toContain(`${ORIGIN}/admin/attendees/${samples.admin_new_registration_alert.registration.id}`);
        expect(email.text).toContain("Check their membership");
        expect(email.text).not.toContain("Warm regards");
        expect(email.subject).toBe("New registration: Alex Nguyen, Three-day conference only");
    });

    it("shows the workshop dates only for the bundle", () => {
        expect(renderEmail(samples.non_member_confirmation, ORIGIN).text).toMatch(/Pre-conference workshop/);
        expect(renderEmail(samples.membership_approved, ORIGIN).text).not.toMatch(/Pre-conference workshop/);
    });
});

describe("the tax receipt (P2-19b)", () => {
    it("shows who paid whom, when, for what, the total and the GST note, like GANZ's webinar receipt", () => {
        const email = renderEmail(samples.payment_receipt, ORIGIN);
        expect(email.subject).toBe("Your GANZ tax receipt GANZ27-3F9A0C1B");
        for (const text of [email.text, email.html]) {
            expect(text).toContain("Tax Receipt");
            expect(text).toContain("GANZ27-3F9A0C1B");
            expect(text).toContain("12 January 2027");
            expect(text).toContain("Sam Taylor");
            expect(text).toContain("Gestalt Australia &");
            expect(text).toContain(GANZ_ORGANISATION.abn);
            expect(text).toContain("$1,235.00");
            expect(text).toContain("pi_3QExample1234567");
            expect(text).toContain(GANZ_RECEIPT_DETAILS.gstNote);
        }
        expect(email.text).toContain("1 x GANZ Conference 2027 – Conference + two-day pre-conference workshop, Early Bird, non-member price: $1,235.00");
        expect(email.text).toContain("Total: $1,235.00 AUD");
        expect(`${email.html} ${email.text}`).not.toMatch(/deduct/i);
    });

    it("has its own number and amount for a paid difference", () => {
        const email = renderEmail(DIFFERENCE_RECEIPT_PREVIEW, ORIGIN);
        expect(email.subject).toBe("Your GANZ tax receipt GANZ27-3F9A0C1B-D");
        expect(email.text).toContain("Total: $150.00 AUD");
    });

    it("is pointed to from the confirmation emails", () => {
        expect(renderEmail(samples.non_member_confirmation, ORIGIN).text).toContain("Your GANZ tax receipt comes in a separate email");
        expect(renderEmail(samples.member_payment_received, ORIGIN).text).toContain("Your GANZ tax receipt comes in a separate email");
    });
});

describe("formatEmailDateTime", () => {
    it("says the day, date and time in Brisbane", () => {
        expect(formatEmailDateTime("2027-01-13T05:30:00Z")).toBe("Wednesday 13 January 2027 at 3:30 pm (Brisbane time)");
    });
});
