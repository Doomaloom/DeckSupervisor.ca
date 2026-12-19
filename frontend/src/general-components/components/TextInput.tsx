import type React from "react";
import { cn } from "../classNames";

export type TextInputProps = React.InputHTMLAttributes<HTMLInputElement> & {
    tone?: "default" | "accent";
};

const toneClasses: Record<NonNullable<TextInputProps["tone"]>, string> = {
    default: "bg-bg",
    accent: "bg-accent",
};

export function TextInput(
    { tone = "default", className, ...props }: TextInputProps,
) {
    return (
        <input
            className={cn(
                "min-w-0 rounded-2xl border border-control px-3 py-2 text-sm max-md:min-h-11 max-md:text-base text-text placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60",
                toneClasses[tone],
                className,
            )}
            {...props}
        />
    );
}
