// https://nuxt.com/docs/4.x/api/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: "2026-11-23",
  ssr: true,
  modules: ["@nuxt/ui", "@nuxtjs/i18n"],
  // Outfit is self-hosted from the package (no font host or CDN); see ADR 006.
  css: ["@fontsource-variable/outfit", "~/assets/css/main.css"],
  devtools: { enabled: false },
  telemetry: false,

  runtimeConfig: {
    public: {
      // Public URL of the API (better-auth under /api/auth); NUXT_PUBLIC_API_URL at runtime.
      apiUrl: "http://localhost:3000",
      // Error tracking (EST-03.3): off unless NUXT_PUBLIC_SENTRY_DSN is set. See deploy/README.md.
      sentryDsn: "",
      sentryEnvironment: "development",
      appVersion: "dev",
    },
  },

  routeRules: {
    // Shared simulation (FE-03.4): the token in the path is the key to the data, so the page is
    // never indexed, cached or sent as a referrer.
    "/s/**": {
      headers: {
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex, nofollow",
      },
    },
  },

  ui: {
    // No external font provider: Outfit is bundled from @fontsource-variable/outfit.
    fonts: false,
  },

  icon: {
    // Icons are bundled from the local Lucide collection; never fetched from the Iconify API.
    serverBundle: { collections: ["lucide"] },
    fallbackToApi: false,
  },

  i18n: {
    defaultLocale: "pt-BR",
    strategy: "no_prefix",
    detectBrowserLanguage: false,
    locales: [{ code: "pt-BR", language: "pt-BR", name: "Português (Brasil)", file: "pt-BR.json" }],
  },

  typescript: {
    strict: true,
    // Component tests run in the Nuxt runtime, so they type-check with the app.
    tsConfig: { include: ["../test/nuxt/**/*"] },
    // Tooling files and tests run in Node, outside the app context.
    nodeTsConfig: {
      compilerOptions: { types: ["node"] },
      include: ["../vitest.config.ts", "../test/unit/**/*", "../test/e2e/**/*"],
    },
  },
})
