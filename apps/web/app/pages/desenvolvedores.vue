<script setup lang="ts">
// Developer portal (FE-04.3, RF-15): public guide to the `/v1` API. The contract itself is in the
// OpenAPI reference served by the API (`/docs`); this page only links to it.
import {
  AUTH_HEADER,
  ERROR_CODES,
  PROBLEM_EXAMPLE,
  PUBLIC_ROUTES,
  SDK_PACKAGE,
  apiBase,
  curlCalculation,
  sdkCalculation,
} from "~/utils/developer-docs"

const { t } = useI18n()
const { apiUrl } = useRuntimeConfig().public
const base = computed(() => apiBase(apiUrl))
const referenceUrl = computed(() => `${base.value}/docs`)
const openApiUrl = computed(() => `${base.value}/openapi.json`)
const curl = computed(() => curlCalculation(apiUrl))
const sdk = computed(() => sdkCalculation(apiUrl))

const sections = ["inicio", "autenticacao", "limites", "erros", "rotas", "versoes"] as const

useHead({ title: () => t("dev.title") })
</script>

<template>
  <UContainer class="py-12 sm:py-16">
    <header class="surface-glass motion-enter p-8 sm:p-12">
      <p class="text-sm font-semibold text-primary">{{ t("dev.eyebrow") }}</p>
      <h1 class="mt-3 text-3xl font-semibold tracking-tight text-highlighted sm:text-4xl">
        {{ t("dev.title") }}
      </h1>
      <p class="mt-4 max-w-2xl text-lg text-muted">{{ t("dev.description") }}</p>
      <div class="mt-6 flex flex-wrap gap-3">
        <UButton :to="referenceUrl" target="_blank" external icon="i-lucide-book-open">
          {{ t("dev.reference") }}
        </UButton>
        <UButton :to="openApiUrl" target="_blank" external variant="outline"
          >OpenAPI (JSON)</UButton
        >
      </div>
      <nav :aria-label="t('dev.toc')" class="mt-6">
        <ul class="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <li v-for="s in sections" :key="s">
            <a :href="`#${s}`" class="text-primary hover:underline">{{ t(`dev.${s}.title`) }}</a>
          </li>
        </ul>
      </nav>
    </header>

    <div class="mt-10 max-w-3xl space-y-12">
      <section id="inicio" class="space-y-4">
        <h2 class="text-2xl font-semibold text-highlighted">{{ t("dev.inicio.title") }}</h2>
        <ol class="list-decimal space-y-2 pl-5 text-default">
          <li>{{ t("dev.inicio.step1") }}</li>
          <li>{{ t("dev.inicio.step2") }}</li>
          <li>{{ t("dev.inicio.step3") }}</li>
        </ol>
        <UAlert color="warning" variant="subtle" :description="t('dev.inicio.keysPending')" />
        <h3 class="font-semibold text-highlighted">curl</h3>
        <pre
          data-testid="curl"
          class="overflow-x-auto rounded-md bg-elevated p-4 text-sm"
        ><code>{{ curl }}</code></pre>
        <h3 class="font-semibold text-highlighted">SDK TypeScript</h3>
        <UAlert
          color="neutral"
          variant="subtle"
          :description="t('dev.inicio.sdkPending', { pkg: SDK_PACKAGE })"
        />
        <pre
          data-testid="sdk"
          class="overflow-x-auto rounded-md bg-elevated p-4 text-sm"
        ><code>{{ sdk }}</code></pre>
        <p class="text-muted">{{ t("dev.inicio.result") }}</p>
      </section>

      <section id="autenticacao" class="space-y-4">
        <h2 class="text-2xl font-semibold text-highlighted">{{ t("dev.autenticacao.title") }}</h2>
        <p>{{ t("dev.autenticacao.body") }}</p>
        <pre
          class="overflow-x-auto rounded-md bg-elevated p-4 text-sm"
        ><code>{{ AUTH_HEADER }}</code></pre>
        <p>{{ t("dev.autenticacao.environments") }}</p>
        <p>{{ t("dev.autenticacao.secret") }}</p>
      </section>

      <section id="limites" class="space-y-4">
        <h2 class="text-2xl font-semibold text-highlighted">{{ t("dev.limites.title") }}</h2>
        <ul class="list-disc space-y-1 pl-5">
          <li>{{ t("dev.limites.perKey") }}</li>
          <li>{{ t("dev.limites.perOffice") }}</li>
        </ul>
        <p>{{ t("dev.limites.body") }}</p>
        <p class="text-sm text-muted">{{ t("dev.limites.provisional") }}</p>
      </section>

      <section id="erros" class="space-y-4">
        <h2 class="text-2xl font-semibold text-highlighted">{{ t("dev.erros.title") }}</h2>
        <p>{{ t("dev.erros.body") }}</p>
        <pre
          class="overflow-x-auto rounded-md bg-elevated p-4 text-sm"
        ><code>{{ PROBLEM_EXAMPLE }}</code></pre>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-sm">
            <thead>
              <tr class="border-b border-default">
                <th class="py-2 pr-4">{{ t("dev.erros.status") }}</th>
                <th class="py-2 pr-4">code</th>
                <th class="py-2">{{ t("dev.erros.meaning") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="e in ERROR_CODES" :key="e.code" class="border-b border-default">
                <td class="py-2 pr-4 tabular-nums">{{ e.status }}</td>
                <td class="py-2 pr-4 font-mono">{{ e.code }}</td>
                <td class="py-2">{{ t(`dev.erros.codes.${e.code}`) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>{{ t("dev.erros.other") }}</p>
      </section>

      <section id="rotas" class="space-y-4">
        <h2 class="text-2xl font-semibold text-highlighted">{{ t("dev.rotas.title") }}</h2>
        <dl class="space-y-4">
          <div v-for="r in PUBLIC_ROUTES" :key="r.id">
            <dt class="font-mono text-sm font-semibold text-highlighted">
              {{ r.method }} {{ r.path }}
              <UBadge color="neutral" variant="subtle" size="sm" class="ml-2">{{ r.scope }}</UBadge>
            </dt>
            <dd class="mt-1">{{ t(`dev.rotas.${r.id}`) }}</dd>
          </div>
        </dl>
        <p>{{ t("dev.rotas.decimals") }}</p>
        <p>
          <a
            :href="referenceUrl"
            target="_blank"
            rel="noopener"
            class="text-primary hover:underline"
          >
            {{ t("dev.rotas.seeReference") }}
          </a>
        </p>
      </section>

      <section id="versoes" class="space-y-4">
        <h2 class="text-2xl font-semibold text-highlighted">{{ t("dev.versoes.title") }}</h2>
        <ul class="list-disc space-y-1 pl-5">
          <li>{{ t("dev.versoes.path") }}</li>
          <li>{{ t("dev.versoes.additive") }}</li>
          <li>{{ t("dev.versoes.breaking") }}</li>
          <li>{{ t("dev.versoes.deprecation") }}</li>
          <li>{{ t("dev.versoes.engine") }}</li>
        </ul>
        <p class="text-sm text-muted">{{ t("dev.versoes.pending") }}</p>
      </section>
    </div>
  </UContainer>
</template>
