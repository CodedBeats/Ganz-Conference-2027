"use client";

import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { INPUT_CLASS } from "@/components/register/FormFields";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { id: string };

/** A password field with a show/hide toggle, for the login and reset forms. */
export const PasswordInput = ({ className, ...inputProps }: PasswordInputProps) => {
    const [isVisible, setIsVisible] = useState(false);

    return (
        <div className="relative">
            <input type={isVisible ? "text" : "password"} required className={cn(INPUT_CLASS, "pr-14", className)} {...inputProps} />
            <button
                type="button"
                onClick={() => setIsVisible((prev) => !prev)}
                aria-label={isVisible ? "Hide password" : "Show password"}
                aria-controls={inputProps.id}
                className="absolute top-1/2 right-4 -translate-y-1/2 rounded-full p-1 text-teal-dark/50 transition-colors hover:text-teal-dark"
            >
                {isVisible ? <EyeOff className="size-5" aria-hidden="true" /> : <Eye className="size-5" aria-hidden="true" />}
            </button>
        </div>
    );
};
