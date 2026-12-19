export const generalTheme = {
    colors: {
        primary: "var(--accent)",
        secondary: "var(--action-hover)",
        // The original utility names use accent for panels and inverse text.
        accent: "var(--surface)",
        text: "var(--ink)",
        bg: "var(--bg)",
        header: "var(--warning)",
        hover: "var(--wash)",
        danger: "var(--danger)",
        dangerHover: "var(--danger-hover)",
        actionHover: "var(--action-hover)",
        onAction: "var(--on-action)",
        success: "var(--success)",
        muted: "var(--muted)",
        line: "var(--line)",
        control: "var(--border)",
    },
    borderRadius: {
        md: "4px",
        lg: "4px",
        xl: "4px",
        "2xl": "4px",
        "3xl": "6px",
        card: "6px",
    },
    fontFamily: {
        sans: ["Rubik", "sans-serif"],
    },
} as const;
