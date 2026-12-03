/**
 * The shared look of every registration email, in HTML and plain text.
 *
 * @remarks
 * A template describes its email as a list of {@link EmailBlock}s; {@link renderEmailDocument}
 * turns that into both versions, so the plain text always says the same as the HTML.
 *
 * The HTML follows GANZ's own webinar receipt (`public/design/ganz_example-receipt.html`): one
 * 640px column of tables with inline styles (what Gmail and Outlook render reliably), the logo on
 * top and GANZ's details in the footer. Campton loads from the site where the mail app allows web
 * fonts (Apple Mail); everywhere else it falls back to Helvetica/Arial. Images use absolute URLs
 * from the site's origin, so they only show once the site is reachable (not on a protected preview).
 *
 * Client-safe.
 *
 * @module
 */
import { GANZ_ORGANISATION } from "../config";
import { TEST_SUBJECT_PREFIX } from "../emails";
import { html, SafeHtml, textWithBreaks } from "./html";

/** One piece of an email body. Text is plain text everywhere; it's escaped for the HTML. */
export type EmailBlock =
    | { kind: "paragraph"; text: string }
    /** A label/value summary, e.g. the ticket and amount paid. */
    | { kind: "details"; rows: readonly { label: string; value: string }[] }
    /** The one thing to click. */
    | { kind: "button"; label: string; href: string }
    /** A secondary link, shown as its own line. */
    | { kind: "link"; label: string; href: string }
    /** A highlighted box, e.g. a deadline or GANZ's note. */
    | { kind: "note"; title?: string; text: string }
    | { kind: "list"; items: readonly string[] }
    /** A receipt's product table, with formatted amounts and the total. */
    | { kind: "items"; rows: readonly { description: string; quantity: number; amount: string }[]; total: string };

export interface EmailDocument {
    subject: string;
    /** Shown after the subject in most inboxes; never visible in the email itself. */
    preheader: string;
    heading: string;
    blocks: readonly EmailBlock[];
    /** A test registration (`livemode = false`): `[TEST]` subject and a banner. */
    isTest: boolean;
    /** Ends with the conference team's sign-off. Off for GANZ's internal alerts. */
    hasSignOff?: boolean;
}

export interface RenderedEmail {
    subject: string;
    html: string;
    text: string;
}

const COLOURS = {
    tealDark: "#06424b",
    teal: "#029db2",
    gold: "#f9be19",
    cream: "#f2f1ec",
    tealPale: "#eaf5f6",
    text: "#1f2d30",
    muted: "#5b6b6e",
} as const;

const FONT = "Campton, Helvetica, Arial, sans-serif";

const SIGN_OFF = ["Warm regards,", "The GANZ Conference 2027 team"] as const;

const TEST_BANNER =
    "This is a test registration, made with a Stripe test card. No real payment was taken, and it will be deleted before registrations open.";

// Blocks -------------------------------------------------------------------------------------------

const paragraphStyle = `margin: 0 0 16px; font-size: 16px; line-height: 24px; color: ${COLOURS.text};`;

function blockHtml(block: EmailBlock): SafeHtml {
    switch (block.kind) {
        case "paragraph":
            return html`<p style="${paragraphStyle}">${textWithBreaks(block.text)}</p>`;
        case "details":
            return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 20px; border-collapse: collapse; background-color: ${COLOURS.tealPale}; border-radius: 12px;">
${block.rows.map(
    (row) => html`<tr>
<td style="padding: 10px 16px; font-size: 14px; line-height: 20px; color: ${COLOURS.muted}; width: 40%; vertical-align: top;">${row.label}</td>
<td style="padding: 10px 16px; font-size: 15px; line-height: 20px; color: ${COLOURS.text}; font-weight: bold; vertical-align: top;">${row.value}</td>
</tr>`,
)}
</table>`;
        case "button":
            return html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin: 4px 0 24px;">
<tr><td style="border-radius: 999px; background-color: ${COLOURS.tealDark};">
<a href="${block.href}" style="display: inline-block; padding: 14px 28px; font-family: ${FONT}; font-size: 16px; font-weight: bold; color: #ffffff; text-decoration: none; border-radius: 999px;">${block.label}</a>
</td></tr>
</table>`;
        case "link":
            return html`<p style="${paragraphStyle}"><a href="${block.href}" style="color: ${COLOURS.teal}; font-weight: bold;">${block.label}</a></p>`;
        case "note":
            return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 20px;">
<tr><td style="padding: 14px 18px; background-color: ${COLOURS.cream}; border-left: 4px solid ${COLOURS.gold}; font-size: 15px; line-height: 22px; color: ${COLOURS.text};">
${block.title ? html`<strong>${block.title}</strong><br>` : ""}${textWithBreaks(block.text)}
</td></tr>
</table>`;
        case "list":
            return html`<ul style="margin: 0 0 16px; padding-left: 22px; font-size: 16px; line-height: 24px; color: ${COLOURS.text};">
${block.items.map((item) => html`<li style="margin: 0 0 8px;">${item}</li>`)}
</ul>`;
        case "items": {
            const cell = `padding: 8px 10px; border: 1px solid #dddddd; font-size: 14px; line-height: 20px; color: ${COLOURS.text}; text-align: left; vertical-align: top;`;
            return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 0 0 16px; border-collapse: collapse;">
<tr><th style="${cell}">Product</th><th style="${cell} width: 70px;">Quantity</th><th style="${cell} width: 100px;">Price</th></tr>
${block.rows.map((row) => html`<tr><td style="${cell}">${row.description}</td><td style="${cell}">${row.quantity}</td><td style="${cell}">${row.amount}</td></tr>`)}
<tr><th colspan="2" style="${cell}">Total</th><th style="${cell}">${block.total}</th></tr>
</table>`;
        }
    }
}

function blockText(block: EmailBlock): string {
    switch (block.kind) {
        case "paragraph":
            return block.text;
        case "details":
            return block.rows.map((row) => `${row.label}: ${row.value}`).join("\n");
        case "button":
        case "link":
            return `${block.label}:\n${block.href}`;
        case "note":
            return block.title ? `${block.title}\n${block.text}` : block.text;
        case "list":
            return block.items.map((item) => `- ${item}`).join("\n");
        case "items":
            return [...block.rows.map((row) => `${row.quantity} x ${row.description}: ${row.amount}`), `Total: ${block.total}`].join("\n");
    }
}

// Page ---------------------------------------------------------------------------------------------

function footerHtml(): SafeHtml {
    const ganz = GANZ_ORGANISATION;
    const linkStyle = `color: ${COLOURS.cream}; text-decoration: underline;`;
    return html`<tr><td style="padding: 24px 40px; background-color: ${COLOURS.tealDark}; text-align: center; font-size: 12px; line-height: 20px; color: ${COLOURS.cream};">
<strong>${ganz.name}</strong><br>
${ganz.postalAddress}<br>
<a href="${ganz.website}" style="${linkStyle}">${ganz.websiteLabel}</a> &nbsp;|&nbsp; <a href="mailto:${ganz.contactEmail}" style="${linkStyle}">${ganz.contactEmail}</a><br>
ABN ${ganz.abn}
</td></tr>`;
}

function footerText(): string {
    const ganz = GANZ_ORGANISATION;
    return [ganz.name, ganz.postalAddress, `${ganz.websiteLabel} | ${ganz.contactEmail}`, `ABN ${ganz.abn}`].join("\n");
}

/** The subject as sent: with `[TEST]` in front for a test registration. */
export function emailSubject(subject: string, isTest: boolean): string {
    return isTest ? `${TEST_SUBJECT_PREFIX}${subject}` : subject;
}

/**
 * Renders an email in both versions.
 *
 * @param origin - The site's origin (`siteOrigin()`), for the logo and the font files.
 */
export function renderEmailDocument(document: EmailDocument, origin: string): RenderedEmail {
    const { isTest, hasSignOff = true } = document;
    const subject = emailSubject(document.subject, isTest);

    const page = html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${subject}</title>
<style>
@font-face { font-family: Campton; font-weight: 400; src: url("${origin}/design/fonts/Campton-Book.ttf") format("truetype"); }
@font-face { font-family: Campton; font-weight: 700; src: url("${origin}/design/fonts/Campton-Bold.ttf") format("truetype"); }
body { margin: 0; padding: 0; }
</style>
</head>
<body style="margin: 0; padding: 0; background-color: ${COLOURS.cream}; font-family: ${FONT};">
<div style="display: none; max-height: 0; overflow: hidden; opacity: 0;">${document.preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: ${COLOURS.cream};">
<tr><td align="center" style="padding: 24px 12px;">
<table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="width: 100%; max-width: 640px; background-color: #ffffff; font-family: ${FONT};">
<tr><td align="center" style="padding: 28px 40px 8px;">
<img src="${origin}/design/logo/GANZLogo_FullColour.png" width="180" alt="${GANZ_ORGANISATION.name}" style="display: block; width: 180px; max-width: 60%; height: auto; border: 0;">
</td></tr>
${isTest ? html`<tr><td style="padding: 16px 40px 0;"><p style="margin: 0; padding: 12px 16px; background-color: ${COLOURS.gold}; border-radius: 8px; font-size: 14px; line-height: 20px; color: ${COLOURS.tealDark}; font-weight: bold;">${TEST_BANNER}</p></td></tr>` : ""}
<tr><td style="padding: 24px 40px 8px;">
<h1 style="margin: 0 0 20px; font-size: 26px; line-height: 32px; font-weight: bold; color: ${COLOURS.tealDark};">${document.heading}</h1>
${document.blocks.map(blockHtml)}
${hasSignOff ? html`<p style="${paragraphStyle}">${SIGN_OFF[0]}<br>${SIGN_OFF[1]}</p>` : ""}
</td></tr>
${footerHtml()}
</table>
</td></tr>
</table>
</body>
</html>`;

    const text = [
        ...(isTest ? [`*** ${TEST_BANNER} ***`] : []),
        document.heading,
        ...document.blocks.map(blockText),
        ...(hasSignOff ? [SIGN_OFF.join("\n")] : []),
        `--\n${footerText()}`,
    ].join("\n\n");

    return { subject, html: page.value, text };
}
