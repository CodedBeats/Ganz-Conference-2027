/**
 * Building email HTML safely from strings.
 *
 * @remarks
 * Every value interpolated into {@link html} is escaped unless it's already {@link SafeHtml}
 * (another `html` fragment), so a name like `<b>Sam</b>` or an admin's reject reason can never
 * inject markup. Plain strings, no dependency: email HTML is a handful of tables.
 *
 * Client-safe.
 *
 * @module
 */

/** HTML that has already been escaped or built by {@link html}. */
export class SafeHtml {
    constructor(readonly value: string) {}

    toString(): string {
        return this.value;
    }
}

const ESCAPES: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
};

/** Escapes text for use in HTML content or a quoted attribute. */
export function escapeHtml(text: string): string {
    return text.replace(/[&<>"']/g, (character) => ESCAPES[character]);
}

/** Interpolated values `html` accepts: text (escaped), fragments (kept), lists, and nothing. */
export type HtmlValue = SafeHtml | string | number | null | undefined | false | readonly HtmlValue[];

function render(value: HtmlValue): string {
    if (value === null || value === undefined || value === false) return "";
    if (value instanceof SafeHtml) return value.value;
    if (Array.isArray(value)) return value.map(render).join("");
    return escapeHtml(String(value));
}

/**
 * A tagged template that escapes everything interpolated into it.
 *
 * @example
 * html`<p>Hi ${name},</p>` // name is escaped
 */
export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {
    let out = strings[0];
    values.forEach((value, index) => {
        out += render(value) + strings[index + 1];
    });
    return new SafeHtml(out);
}

/** Line breaks in plain text (e.g. an admin's reason) as `<br>`, with the text escaped. */
export function textWithBreaks(text: string): SafeHtml {
    return new SafeHtml(escapeHtml(text).replace(/\r?\n/g, "<br>"));
}
