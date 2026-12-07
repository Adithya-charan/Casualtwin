/** @type {import('tailwindcss').Config} */
// Visual System v2: neutral-first (ISA-101). Colour only carries meaning.
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    fontSize: {
      "2xs": ["11px", { lineHeight: "14px", letterSpacing: "0.06em" }],
      xs: ["12px", { lineHeight: "16px" }],
      sm: ["13px", { lineHeight: "18px" }],
      base: ["14px", { lineHeight: "20px" }],
      md: ["16px", { lineHeight: "24px" }],
      lg: ["20px", { lineHeight: "28px", letterSpacing: "-0.01em" }],
      xl: ["28px", { lineHeight: "32px", letterSpacing: "-0.02em" }],
      "2xl": ["40px", { lineHeight: "44px", letterSpacing: "-0.025em" }],
      "3xl": ["64px", { lineHeight: "64px", letterSpacing: "-0.03em" }],
      "4xl": ["88px", { lineHeight: "84px", letterSpacing: "-0.035em" }],
    },
    extend: {
      colors: {
        bg: "#0A0C10",
        graphite: "#0E1014",
        surface: "#111418",
        surface2: "#171B21",
        border: "#1E242C",
        text: "#E8ECF1",
        muted: "#8A94A3",
        accent: "#4C8DFF",
        cause: "#3CC4D6",
        symptom: "#9C8CE0",
        target: "#E5484D",
        success: "#3DB36B",
        predicted: "#5B9BF0",
        warning: "#D99A2B",
        danger: "#E5484D",
        edgepos: "#4AA8D8",
        edgeneg: "#D98A4A",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["JetBrains Mono", "ui-monospace", "monospace"],
      },
      borderRadius: { panel: "6px", media: "10px" },
      transitionTimingFunction: { ct: "cubic-bezier(0.16, 1, 0.3, 1)" },
    },
  },
  plugins: [],
};
