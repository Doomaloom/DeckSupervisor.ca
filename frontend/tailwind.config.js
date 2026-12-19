import { generalTheme } from "./src/general-components/theme.ts";

/** @type {import('tailwindcss').Config} */
export default {
    content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
    theme: { extend: generalTheme },
    plugins: [],
};
