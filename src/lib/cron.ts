import "server-only";
import { timingSafeEqual } from "node:crypto";

/**
 * Whether a request comes from Vercel Cron.
 *
 * @remarks
 * When `CRON_SECRET` is set in the project, Vercel sends it on every cron call as
 * `Authorization: Bearer <CRON_SECRET>`. Compared in constant time. With no secret configured,
 * nothing is accepted, so a cron route is never left open by a missing variable.
 *
 * @param authorization - The request's `Authorization` header.
 * @param secret - Defaults to `CRON_SECRET`.
 */
export function isAuthorizedCronRequest(authorization: string | null, secret: string | undefined = process.env.CRON_SECRET): boolean {
    if (!secret || !authorization) return false;
    const expected = Buffer.from(`Bearer ${secret}`);
    const actual = Buffer.from(authorization);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
}
