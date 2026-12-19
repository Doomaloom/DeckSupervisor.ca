import type React from "react";
import { cn } from "../classNames";

export type TextareaProps =
    & React.TextareaHTMLAttributes<HTMLTextAreaElement>
    & {
        minRowsClassName?: string;
    };

export function Textarea({
    minRowsClassName = "min-h-[120px]",
    className,
    ...props
}: TextareaProps) {
    return (
        <textarea
            className={cn(
                minRowsClassName,
                "min-w-0 rounded-2xl border border-control bg-bg px-3 py-2 text-sm max-md:text-base text-text placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60",
                className,
            )}
            {...props}
        />
    );
}
