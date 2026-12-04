import { auroraColors } from "./theme/aurora"

export default defineAppConfig({
  // Placeholder product name, shown in the header, footer and page titles (Q-01).
  appName: "tax-reform-saas",

  ui: {
    colors: auroraColors,
    // Nuxt UI dims alert descriptions (`opacity-90`); full opacity keeps them at 4.5:1 on the tint.
    alert: { slots: { description: "opacity-100" } },
    // Nuxt UI rounds the checkbox box with `rounded-sm`, which is `--ui-radius` (0.5rem in Aurora):
    // a full circle on a 16px box that reads as a radio. The quarter radius keeps it square.
    checkbox: { slots: { base: "rounded-xs" } },
    button: {
      // Nuxt UI darkens solid buttons on hover with transparency (`bg-primary/75`), which drops
      // white text below 4.5:1. Hover and active use the next opaque shade instead.
      compoundVariants: [
        {
          color: "primary",
          variant: "solid",
          // Solid primary uses its own Aurora tokens (main.css): violet 500 in light mode and a
          // deeper violet 600 in dark mode, both with white text, so the main action stands out.
          class:
            "bg-(color:--aurora-solid-primary) text-(color:--aurora-on-solid-primary) hover:bg-(color:--aurora-solid-primary-hover) active:bg-(color:--aurora-solid-primary-hover) disabled:bg-(color:--aurora-solid-primary) aria-disabled:bg-(color:--aurora-solid-primary)",
        },
        {
          // Outline buttons tint on hover (`bg-primary/10`); the text moves to the next shade.
          color: "primary",
          variant: "outline",
          class:
            "hover:text-primary-600 active:text-primary-600 dark:hover:text-primary-300 dark:active:text-primary-300",
        },
        {
          color: "secondary",
          variant: "solid",
          class:
            "hover:bg-secondary-800 active:bg-secondary-800 dark:hover:bg-secondary-300 dark:active:bg-secondary-300",
        },
        {
          color: "success",
          variant: "solid",
          class:
            "hover:bg-success-800 active:bg-success-800 dark:hover:bg-success-300 dark:active:bg-success-300",
        },
        {
          color: "info",
          variant: "solid",
          class:
            "hover:bg-info-800 active:bg-info-800 dark:hover:bg-info-300 dark:active:bg-info-300",
        },
        {
          color: "warning",
          variant: "solid",
          class:
            "hover:bg-warning-800 active:bg-warning-800 dark:hover:bg-warning-300 dark:active:bg-warning-300",
        },
        {
          color: "error",
          variant: "solid",
          class:
            "hover:bg-error-800 active:bg-error-800 dark:hover:bg-error-300 dark:active:bg-error-300",
        },
      ],
    },
  },
})
