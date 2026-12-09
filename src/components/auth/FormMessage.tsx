import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const TONE_CLASS = {
    error: "bg-red-50 text-red-800",
    success: "bg-teal-light text-teal-dark",
} as const;

/** A status line under the login and reset forms. Errors are announced straight away, successes politely. */
export const FormMessage = ({ tone, children }: { tone: keyof typeof TONE_CLASS; children: ReactNode }) => (
    <p role={tone === "error" ? "alert" : "status"} className={cn("rounded-2xl px-4 py-3 text-sm font-medium", TONE_CLASS[tone])}>
        {children}
    </p>
);
