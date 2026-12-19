import type React from "react";
import { cn } from "../classNames";

export type CardVariant = "panel" | "subtle" | "interactive" | "plain";

export type CardProps = React.HTMLAttributes<HTMLDivElement> & {
    variant?: CardVariant;
};

const variantClasses: Record<CardVariant, string> = {
    plain: "text-text",
    panel:
        "rounded-card border-2 border-line bg-accent p-6 max-md:p-4 text-text shadow-md",
    subtle: "rounded-card border border-line bg-bg p-4 text-text",
    interactive:
        "rounded-card border-2 border-line bg-accent p-6 max-md:p-4 text-text shadow-md transition hover:-translate-y-0.5 hover:border-secondary",
};

export function Card({ variant = "panel", className, ...props }: CardProps) {
    return (
        <div
            className={cn(variantClasses[variant], className)}
            {...props}
        />
    );
}
