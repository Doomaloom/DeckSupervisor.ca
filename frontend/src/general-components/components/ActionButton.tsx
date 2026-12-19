import type React from "react";
import { cn } from "../classNames";

export type ActionButtonVariant =
    | "primary"
    | "secondary"
    | "outline"
    | "danger"
    | "ghost";
export type ActionButtonSize = "sm" | "md" | "lg";

export type ActionButtonProps =
    & React.ButtonHTMLAttributes<HTMLButtonElement>
    & {
        variant?: ActionButtonVariant;
        size?: ActionButtonSize;
        fullWidth?: boolean;
    };

const variantClasses: Record<ActionButtonVariant, string> = {
    primary: "bg-primary text-onAction hover:bg-actionHover",
    secondary: "bg-secondary text-onAction hover:bg-primary",
    outline: "border border-control text-secondary hover:bg-bg",
    danger: "bg-danger text-onAction hover:bg-dangerHover",
    ghost: "text-secondary hover:bg-bg",
};

const sizeClasses: Record<ActionButtonSize, string> = {
    sm: "px-3 py-1 text-sm",
    md: "px-4 py-2 text-sm",
    lg: "px-5 py-2 text-base",
};

export function ActionButton({
    variant = "secondary",
    size = "md",
    fullWidth = false,
    type = "button",
    className,
    ...props
}: ActionButtonProps) {
    return (
        <button
            type={type}
            className={cn(
                "rounded-2xl font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 max-md:min-h-11 max-md:min-w-11",
                variantClasses[variant],
                sizeClasses[size],
                fullWidth && "w-full",
                className,
            )}
            {...props}
        />
    );
}
