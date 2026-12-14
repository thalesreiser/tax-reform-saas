import { sql } from "drizzle-orm"
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core"
import { authOrganizations } from "./auth-schema.js"

export * from "./auth-schema.js"

/*
 * Tenancy model (RNF-02): `offices` is the tenant root and every tenant-scoped table carries an
 * `office_id`. Row-level security is not declared here: it lives in hand-written SQL migrations
 * (see README "Database"), because drizzle-kit cannot express FORCE ROW LEVEL SECURITY or the
 * grants to the application role. Every table added here needs that migration too; the
 * integration suite fails if a table with `office_id` is missing it.
 */

/**
 * Accounting office: the tenant. Its id is the id of a better-auth organization; the row is created
 * and renamed by a trigger on `auth_organizations` in the same transaction (0003_auth_rls.sql).
 */
export const offices = pgTable(
  "offices",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authOrganizations.id),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Profile for reports and the share view (BE-02.1); all optional. CNPJ of the office itself. */
    cnpj: char("cnpj", { length: 14 }),
    contactEmail: text("contact_email"),
    contactPhone: text("contact_phone"),
    /** `#RRGGBB`, upper-case. */
    brandColor: text("brand_color"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("offices_cnpj_check", sql`${t.cnpj} ~ '^[0-9A-Z]{12}[0-9]{2}$'`),
    check("offices_brand_color_check", sql`${t.brandColor} ~ '^#[0-9A-F]{6}$'`),
  ],
)

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" })

/** Maximum logo size, also a CHECK on the table (src/office/logo.ts validates the image). */
export const LOGO_MAX_BYTES = 200 * 1024

/**
 * Logo of an office (BE-02.1): PNG, JPEG or WebP only, validated before it is stored. Kept in
 * Postgres until there is an object storage provider (see README "Office").
 */
export const officeLogos = pgTable(
  "office_logos",
  {
    officeId: uuid("office_id")
      .primaryKey()
      .references(() => offices.id),
    contentType: text("content_type").notNull(),
    data: bytea("data").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /** Hex SHA-256 of `data`: the ETag. */
    sha256: char("sha256", { length: 64 }).notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "office_logos_content_type_check",
      sql`${t.contentType} in ('image/png', 'image/jpeg', 'image/webp')`,
    ),
    check(
      "office_logos_size_check",
      sql`octet_length(${t.data}) <= ${sql.raw(String(LOGO_MAX_BYTES))}`,
    ),
  ],
)

/** Postal address of a client, as the CNPJ registry gives it. */
export interface ClientAddress {
  street: string | null
  number: string | null
  complement: string | null
  district: string | null
  city: string | null
  state: string | null
  postalCode: string | null
  ibgeCode: string | null
}

/** Client company of an office (RF-02). Registry fields come from the CNPJ lookup (BE-02.2). */
export const clients = pgTable(
  "clients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    /** 14 characters, no punctuation; alphanumeric CNPJs (from July 2026) fit as well. */
    cnpj: char("cnpj", { length: 14 }).notNull(),
    legalName: text("legal_name").notNull(),
    tradeName: text("trade_name"),
    address: jsonb("address").$type<ClientAddress>(),
    /** CNAE subclass, 7 digits. */
    mainCnae: text("main_cnae"),
    secondaryCnaes: text("secondary_cnaes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    registrationStatus: text("registration_status"),
    /** `mei`, `simples_nacional` or `unknown`: only what the registry states. */
    taxRegime: text("tax_regime"),
    /** Provider of the registry fields (e.g. `brasilapi`) and when they were fetched. */
    lookupSource: text("lookup_source"),
    lookupFetchedAt: timestamp("lookup_fetched_at", { withTimezone: true }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("clients_office_id_cnpj_key").on(t.officeId, t.cnpj),
    // Target of clientOfficeFk(): a row never points at a client of another office.
    unique("clients_office_id_id_key").on(t.officeId, t.id),
    check("clients_cnpj_check", sql`${t.cnpj} ~ '^[0-9A-Z]{12}[0-9]{2}$'`),
  ],
)

export const FISCAL_REGIMES = ["simples_nacional", "lucro_presumido", "lucro_real", "mei"] as const
export type FiscalRegime = (typeof FISCAL_REGIMES)[number]
export const SIMPLES_ANNEXES = ["I", "II", "III", "IV", "V"] as const
export const OPERATION_TYPES = ["goods", "services"] as const
export const DESTINATIONS = ["intrastate", "interstate"] as const
/** Input grouping only; which purchases give credit is decided by the simulation (MOT-03.2). */
export const PURCHASE_CATEGORIES = [
  "goods_for_resale",
  "inputs",
  "services",
  "energy",
  "rent",
  "freight",
  "fixed_assets",
  "other",
] as const

/**
 * Lucro Presumido activity groups of Lei 9.249/1995 art. 15 (and art. 20 for CSLL). Classification
 * only: the presumption percentages live in packages/tax-legacy (MOT-02.8).
 */
export const PRESUMPTION_ACTIVITIES = [
  "fuel_resale",
  "goods_and_industry",
  "hospital_services",
  "cargo_transport",
  "passenger_transport",
  "small_services",
  "financial",
  "services",
] as const

/** R$ amounts: numeric(15, 2), read and written as decimal strings (never JS numbers). */
const amount = (name: string) => numeric(name, { precision: 15, scale: 2 })
const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "))

/**
 * Client-scoped tables also reference `clients(office_id, id)`, so `office_id` (checked by RLS)
 * and `client_id` always belong to the same office (0011_client_office_fk.sql).
 */
const clientOfficeFk = (table: string, t: { officeId: AnyPgColumn; clientId: AnyPgColumn }) =>
  foreignKey({
    name: `${table}_office_client_fk`,
    columns: [t.officeId, t.clientId],
    foreignColumns: [clients.officeId, clients.id],
  }).onDelete("cascade")

/**
 * Fiscal profile of a client (RF-03, BE-02.3), 1:1 with `clients`. Every field may be empty while
 * the accountant fills it in; `profileCompleteness()` says what a simulation still needs. The
 * regime is the accountant's (`confirmed_by`/`confirmed_at`), not the registry's hint.
 * `version` is the optimistic-concurrency token (ETag / If-Match).
 */
export const clientFiscalProfiles = pgTable(
  "client_fiscal_profiles",
  {
    clientId: uuid("client_id")
      .primaryKey()
      .references(() => clients.id, { onDelete: "cascade" }),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    regime: text("regime"),
    simplesAnnex: text("simples_annex"),
    /** Gross revenue of the last 12 months for the Simples bracket. */
    rbt12: amount("rbt12"),
    mainCnae: text("main_cnae"),
    secondaryCnaes: text("secondary_cnaes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    uf: char("uf", { length: 2 }),
    /** IBGE municipality code, 7 digits. */
    municipalityCode: char("municipality_code", { length: 7 }),
    revenue12m: amount("revenue_12m"),
    /** Payroll of the last 12 months (factor R), optional. */
    payroll12m: amount("payroll_12m"),
    /*
     * BE-02.3b (ADR 012): payroll inputs of CPP, Lucro Presumido activity and Lucro Real profit.
     * All 12-month totals in R$; every field is optional while the accountant fills the profile.
     */
    proLabore12m: amount("pro_labore_12m"),
    /** Payments to individual contributors (contribuintes individuais, e.g. self-employed). */
    individualContributors12m: amount("individual_contributors_12m"),
    /** RAT/GILRAT percent (Lei 8.212/1991 art. 22, II). */
    ratPercent: numeric("rat_percent", { precision: 7, scale: 4 }),
    /** FAP multiplier, 0.5000 to 2.0000 (Decreto 3.048/1999 art. 202-A). */
    fap: numeric("fap", { precision: 5, scale: 4 }),
    fpasCode: char("fpas_code", { length: 3 }),
    /** CPRB (Lei 12.546/2011) chosen instead of CPP on payroll; null when not informed. */
    cprbOption: boolean("cprb_option"),
    presumptionActivity: text("presumption_activity"),
    /** Lucro Real: accounting profit before IRPJ/CSLL (negative for a loss). */
    accountingProfit12m: amount("accounting_profit_12m"),
    irpjAdditions12m: amount("irpj_additions_12m"),
    irpjExclusions12m: amount("irpj_exclusions_12m"),
    irpjPriorLosses: amount("irpj_prior_losses"),
    csllAdditions12m: amount("csll_additions_12m"),
    csllExclusions12m: amount("csll_exclusions_12m"),
    /** CSLL negative base of prior periods. */
    csllPriorLosses: amount("csll_prior_losses"),
    /**
     * BE-02.3c: municipal ISS rate in percent, 2 to 5 (LC 116/2003 art. 8, II, and art. 8-A).
     * Read by the simulation when the client has services revenue.
     */
    issRate: numeric("iss_rate", { precision: 5, scale: 4 }),
    confirmedBy: uuid("confirmed_by"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    clientOfficeFk("client_fiscal_profiles", t),
    check("client_fiscal_profiles_regime_check", sql`${t.regime} in (${inList(FISCAL_REGIMES)})`),
    check(
      "client_fiscal_profiles_municipality_code_check",
      sql`${t.municipalityCode} ~ '^[0-9]{7}$'`,
    ),
    check("client_fiscal_profiles_fpas_code_check", sql`${t.fpasCode} ~ '^[0-9]{3}$'`),
    check(
      "client_fiscal_profiles_presumption_activity_check",
      sql`${t.presumptionActivity} in (${inList(PRESUMPTION_ACTIVITIES)})`,
    ),
    check("client_fiscal_profiles_iss_rate_check", sql`${t.issRate} between 2 and 5`),
  ],
)

/** One line of the sales mix: an NCM (goods) or NBS (services), as a revenue share or amount. */
export const clientSalesMix = pgTable(
  "client_sales_mix",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clientFiscalProfiles.clientId, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    operationType: text("operation_type").notNull(),
    ncm: text("ncm"),
    nbs: text("nbs"),
    description: text("description"),
    /** Percent of revenue, 4 places; or `amount`, never both. */
    sharePercent: numeric("share_percent", { precision: 7, scale: 4 }),
    amount: amount("amount"),
    cst: text("cst"),
    cClassTrib: text("c_class_trib"),
    destination: text("destination").notNull(),
  },
  (t) => [
    index("client_sales_mix_client_id_idx").on(t.clientId),
    clientOfficeFk("client_sales_mix", t),
    check(
      "client_sales_mix_operation_type_check",
      sql`${t.operationType} in (${inList(OPERATION_TYPES)})`,
    ),
    check("client_sales_mix_destination_check", sql`${t.destination} in (${inList(DESTINATIONS)})`),
  ],
)

/** Purchases that may give credit, as an amount per category (last 12 months). */
export const clientCreditablePurchases = pgTable(
  "client_creditable_purchases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clientFiscalProfiles.clientId, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    category: text("category").notNull(),
    description: text("description"),
    amount: amount("amount").notNull(),
  },
  (t) => [
    index("client_creditable_purchases_client_id_idx").on(t.clientId),
    clientOfficeFk("client_creditable_purchases", t),
    check(
      "client_creditable_purchases_category_check",
      sql`${t.category} in (${inList(PURCHASE_CATEGORIES)})`,
    ),
  ],
)

/** Product under ICMS-ST (RF-22, ADR 012): NCM, CEST and its share of sales. */
export const clientStProducts = pgTable(
  "client_st_products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clientFiscalProfiles.clientId, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    ncm: text("ncm").notNull(),
    cest: text("cest"),
    description: text("description"),
    /** Percent of the client's sales, 4 places. */
    sharePercent: numeric("share_percent", { precision: 7, scale: 4 }).notNull(),
  },
  (t) => [
    index("client_st_products_client_id_idx").on(t.clientId),
    clientOfficeFk("client_st_products", t),
  ],
)

/** State tax benefit declared by the accountant (RF-22, ADR 012); applying it is MOT-02.13. */
export const clientStateBenefits = pgTable(
  "client_state_benefits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clientFiscalProfiles.clientId, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    uf: char("uf", { length: 2 }).notNull(),
    code: text("code"),
    description: text("description").notNull(),
    legalReference: text("legal_reference").notNull(),
  },
  (t) => [
    index("client_state_benefits_client_id_idx").on(t.clientId),
    clientOfficeFk("client_state_benefits", t),
  ],
)

/*
 * Financial dashboard (PNL-01.2, ADR 010). Office members read through `trs_app`; the marts are
 * written only by the refresh job through `trs_job` (0010_dashboard_rls.sql), under the same office
 * policy. Mart columns mirror the dbt marts of `painel-clientes` (dbt/models/marts/financeiro).
 */
export const DASHBOARD_UPLOAD_STATUSES = ["pending", "processed", "failed", "expired"] as const
export const DASHBOARD_RUN_STATUSES = ["queued", "running", "succeeded", "failed"] as const
export const DASHBOARD_RUN_SOURCES = ["upload", "conta_azul"] as const
export const ENTRY_TYPES = ["RECEITA", "DESPESA"] as const

/** Column mapping of a client's spreadsheet; its shape is validated by the API (PNL-02.1). */
export const dashboardClientMappings = pgTable(
  "dashboard_client_mappings",
  {
    clientId: uuid("client_id")
      .primaryKey()
      .references(() => clients.id, { onDelete: "cascade" }),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    config: jsonb("config").$type<Record<string, unknown>>().notNull(),
    version: integer("version").notNull().default(1),
    updatedBy: uuid("updated_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [clientOfficeFk("dashboard_client_mappings", t)],
)

/** Metadata of an uploaded file; the file itself is in private storage (PNL-02.2). */
export const dashboardUploads = pgTable(
  "dashboard_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    storagePath: text("storage_path").notNull(),
    originalFilename: text("original_filename").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    status: text("status").notNull().default("pending"),
    uploadedBy: uuid("uploaded_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** The file is deleted from storage after this instant (90 days, PNL-02.2). */
    retainUntil: timestamp("retain_until", { withTimezone: true }).notNull(),
  },
  (t) => [
    index("dashboard_uploads_client_id_idx").on(t.clientId),
    clientOfficeFk("dashboard_uploads", t),
    check(
      "dashboard_uploads_status_check",
      sql`${t.status} in (${inList(DASHBOARD_UPLOAD_STATUSES)})`,
    ),
  ],
)

/** One refresh of a client's marts: ingest, `dbt build`, load (PNL-02.3). */
export const dashboardRefreshRuns = pgTable(
  "dashboard_refresh_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    uploadId: uuid("upload_id").references(() => dashboardUploads.id, { onDelete: "set null" }),
    status: text("status").notNull().default("queued"),
    /** `dt_referencia` and `regime` (`caixa` or `competencia`) of the dbt run. */
    referenceDate: date("reference_date"),
    regime: text("regime"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    /** NULL until dbt ran; false keeps the previous load. */
    dbtTestsPassed: boolean("dbt_tests_passed"),
    /** Counts of passed, failed and skipped tests; never client data. */
    dbtTestSummary: jsonb("dbt_test_summary").$type<Record<string, number>>(),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("dashboard_refresh_runs_client_id_created_at_idx").on(t.clientId, t.createdAt.desc()),
    clientOfficeFk("dashboard_refresh_runs", t),
    check(
      "dashboard_refresh_runs_source_check",
      sql`${t.source} in (${inList(DASHBOARD_RUN_SOURCES)})`,
    ),
    check(
      "dashboard_refresh_runs_status_check",
      sql`${t.status} in (${inList(DASHBOARD_RUN_STATUSES)})`,
    ),
    check("dashboard_refresh_runs_regime_check", sql`${t.regime} in ('caixa', 'competencia')`),
  ],
)

/** Office, client and the run that loaded the row: the columns every mart starts with. */
const martKeys = () => ({
  id: uuid("id").primaryKey().defaultRandom(),
  officeId: uuid("office_id")
    .notNull()
    .references(() => offices.id),
  clientId: uuid("client_id")
    .notNull()
    .references(() => clients.id, { onDelete: "cascade" }),
  refreshRunId: uuid("refresh_run_id")
    .notNull()
    .references(() => dashboardRefreshRuns.id),
})

const entryTypeCheck = (name: string, column: AnyPgColumn) =>
  check(name, sql`${column} in (${inList(ENTRY_TYPES)})`)

/** `fct_resultado_mensal`: one row per client and month. */
export const dashboardMonthlyResults = pgTable(
  "dashboard_monthly_results",
  {
    ...martKeys(),
    dtInicioMes: date("dt_inicio_mes").notNull(),
    vlReceita: amount("vl_receita").notNull(),
    vlDespesa: amount("vl_despesa").notNull(),
    vlResultado: amount("vl_resultado").notNull(),
  },
  (t) => [
    unique("dashboard_monthly_results_month_key").on(t.clientId, t.dtInicioMes),
    clientOfficeFk("dashboard_monthly_results", t),
  ],
)

/** `fct_fluxo_caixa_diario`: one row per client and day with movement. */
export const dashboardDailyCashFlow = pgTable(
  "dashboard_daily_cash_flow",
  {
    ...martKeys(),
    dtData: date("dt_data").notNull(),
    vlEntradaRealizada: amount("vl_entrada_realizada").notNull(),
    vlSaidaRealizada: amount("vl_saida_realizada").notNull(),
    vlSaldoRealizado: amount("vl_saldo_realizado").notNull(),
    vlEntradaPrevista: amount("vl_entrada_prevista").notNull(),
    vlSaidaPrevista: amount("vl_saida_prevista").notNull(),
    vlSaldoPrevisto: amount("vl_saldo_previsto").notNull(),
  },
  (t) => [
    unique("dashboard_daily_cash_flow_day_key").on(t.clientId, t.dtData),
    clientOfficeFk("dashboard_daily_cash_flow", t),
  ],
)

/** `fct_lancamento_vencido`, with the category and account names taken from the dims. */
export const dashboardOverdueEntries = pgTable(
  "dashboard_overdue_entries",
  {
    ...martKeys(),
    idLancamento: text("id_lancamento").notNull(),
    tpLancamento: text("tp_lancamento").notNull(),
    nmCategoria: text("nm_categoria"),
    nmConta: text("nm_conta"),
    nmContraparte: text("nm_contraparte"),
    dtVencimento: date("dt_vencimento").notNull(),
    vlLancamento: amount("vl_lancamento").notNull(),
    nrDiasAtraso: integer("nr_dias_atraso").notNull(),
  },
  (t) => [
    unique("dashboard_overdue_entries_entry_key").on(t.clientId, t.idLancamento),
    entryTypeCheck("dashboard_overdue_entries_type_check", t.tpLancamento),
    clientOfficeFk("dashboard_overdue_entries", t),
  ],
)

/** Category totals per month and type (`top_categorias` of the export), ranked largest first. */
export const dashboardCategoryTotals = pgTable(
  "dashboard_category_totals",
  {
    ...martKeys(),
    dtInicioMes: date("dt_inicio_mes").notNull(),
    tpLancamento: text("tp_lancamento").notNull(),
    nmCategoria: text("nm_categoria").notNull(),
    vlTotal: amount("vl_total").notNull(),
    nrPosicao: integer("nr_posicao").notNull(),
  },
  (t) => [
    unique("dashboard_category_totals_key").on(
      t.clientId,
      t.dtInicioMes,
      t.tpLancamento,
      t.nmCategoria,
    ),
    entryTypeCheck("dashboard_category_totals_type_check", t.tpLancamento),
    clientOfficeFk("dashboard_category_totals", t),
  ],
)

/** `fct_saldo_atual` (INT-01.4): current balance total, one row per client, only from Conta Azul. */
export const dashboardCashBalances = pgTable(
  "dashboard_cash_balances",
  {
    ...martKeys(),
    dtSaldo: date("dt_saldo").notNull(),
    vlSaldo: amount("vl_saldo").notNull(),
    nrContas: integer("nr_contas").notNull(),
  },
  (t) => [
    unique("dashboard_cash_balances_client_key").on(t.clientId),
    clientOfficeFk("dashboard_cash_balances", t),
  ],
)

/**
 * Conta Azul connection of an office (ADR 011). The tokens are an AES-256-GCM envelope written
 * and read by src/conta-azul/token-crypto.ts (and its Python twin); the three token columns are
 * all set or all null.
 */
export const contaAzulConnections = pgTable(
  "conta_azul_connections",
  {
    officeId: uuid("office_id")
      .primaryKey()
      .references(() => offices.id),
    status: text("status").notNull().default("pending"),
    connectedBy: uuid("connected_by"),
    connectedAt: timestamp("connected_at", { withTimezone: true }),
    tokenCiphertext: text("token_ciphertext"),
    tokenKeyVersion: integer("token_key_version"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "conta_azul_connections_token_check",
      sql`(${t.tokenCiphertext} is null) = (${t.tokenKeyVersion} is null) and (${t.tokenCiphertext} is null) = (${t.tokenExpiresAt} is null)`,
    ),
  ],
)

/**
 * Audited actions (RF-18). Adding one: append it here (`db:generate` writes `ALTER TYPE ... ADD
 * VALUE`) and give it a metadata schema in src/audit/events.ts.
 */
export const AUDIT_ACTIONS = [
  "office.created",
  "office.updated",
  "member.invited",
  "member.invitation_canceled",
  "member.invitation_resent",
  "member.invitation_rejected",
  "member.joined",
  "member.role_changed",
  "member.removed",
  "member.left",
  "client.created",
  "client.updated",
  "client.deleted",
  "client.fiscal_profile_updated",
  "client.regime_confirmed",
  "client.dashboard_mapping_updated",
  "client.dashboard_file_uploaded",
  "api_key.created",
  "api_key.rotated",
  "api_key.revoked",
  "simulation.share_link_created",
  "simulation.share_link_revoked",
  "connector.pairing_code_created",
  "connector.token_paired",
  "connector.token_rotated",
  "connector.token_revoked",
] as const
export type AuditAction = (typeof AUDIT_ACTIONS)[number]

export const AUDIT_RESOURCE_TYPES = [
  "office",
  "invitation",
  "member",
  "client",
  "api_key",
  "simulation_share_link",
  "connector_token",
] as const
export type AuditResourceType = (typeof AUDIT_RESOURCE_TYPES)[number]

export const auditAction = pgEnum("audit_action", AUDIT_ACTIONS)
export const auditResourceType = pgEnum("audit_resource_type", AUDIT_RESOURCE_TYPES)

/**
 * Append-only audit log of an office (RF-18). Written only through `recordAudit()`; the API role
 * may insert and read, never update or delete, and a trigger rejects changes even for the owner
 * (0005_audit_events_rls.sql). `metadata` holds ids, roles and field names only, never personal or
 * fiscal data (allow-list per action in src/audit/events.ts). `actor_user_id` has no foreign key on
 * purpose: deleting a user must not rewrite the log.
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    /** NULL for actions taken by the system. */
    actorUserId: uuid("actor_user_id"),
    /** The actor's role in the office when the action happened, if it had one. */
    actorRole: text("actor_role"),
    action: auditAction("action").notNull(),
    resourceType: auditResourceType("resource_type").notNull(),
    resourceId: uuid("resource_id").notNull(),
    /** Millisecond precision, so a JavaScript Date round-trips exactly (pagination cursor). */
    occurredAt: timestamp("occurred_at", { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow(),
    /** `x-request-id` of the request that caused the action. */
    requestId: uuid("request_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index("audit_events_office_id_occurred_at_idx").on(
      t.officeId,
      t.occurredAt.desc(),
      t.id.desc(),
    ),
    check(
      "audit_events_metadata_check",
      sql`jsonb_typeof(${t.metadata}) = 'object' and octet_length(${t.metadata}::text) <= 1024`,
    ),
  ],
)

/**
 * Scopes an API key may carry (RF-10, BE-03.1). Extensible: a new scope is a new value here plus
 * a migration that widens `api_keys_scopes_check`.
 */
export const API_KEY_SCOPES = ["calculations:write", "xml:write", "reference:read"] as const
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]
export const API_KEY_ENVIRONMENTS = ["live", "test"] as const
export type ApiKeyEnvironment = (typeof API_KEY_ENVIRONMENTS)[number]

/**
 * API key of one client company, created by its office (Q-08, BE-03.1). Only an HMAC-SHA-256 of
 * the secret is stored (`secret_hash`, hex); `lookup_id` is the public part of the key, used to find
 * the row before the constant-time comparison. Keys are revoked, never deleted by the API
 * (0019_api_keys.sql); they go away with their client.
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    environment: text("environment").$type<ApiKeyEnvironment>().notNull(),
    lookupId: char("lookup_id", { length: 12 }).notNull(),
    secretHash: text("secret_hash").notNull(),
    scopes: text("scopes").array().$type<ApiKeyScope[]>().notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
    /** The key this one replaced (rotation); no foreign key, like `audit_events.actor_user_id`. */
    rotatedFromId: uuid("rotated_from_id"),
  },
  (t) => [
    unique("api_keys_lookup_id_key").on(t.lookupId),
    index("api_keys_client_id_idx").on(t.clientId),
    clientOfficeFk("api_keys", t),
    check("api_keys_name_check", sql`char_length(${t.name}) between 1 and 100`),
    check("api_keys_environment_check", sql`${t.environment} in (${inList(API_KEY_ENVIRONMENTS)})`),
    check("api_keys_lookup_id_check", sql`${t.lookupId} ~ '^[0-9a-f]{12}$'`),
    check("api_keys_secret_hash_check", sql`${t.secretHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "api_keys_scopes_check",
      sql`cardinality(${t.scopes}) > 0 and ${t.scopes} <@ array[${inList(API_KEY_SCOPES)}]::text[]`,
    ),
  ],
)

/**
 * Public API usage (RF-14, BE-03.2): requests accepted per key in one-minute windows. The rate
 * limit (src/api-keys/rate-limit.ts) reads and increments it, and the same rows are the usage
 * meter per office and per key. Rejected requests (429) are not counted (0020_api_usage.sql).
 */
export const apiUsage = pgTable(
  "api_usage",
  {
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    apiKeyId: uuid("api_key_id")
      .notNull()
      .references(() => apiKeys.id, { onDelete: "cascade" }),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    requestCount: integer("request_count").notNull().default(0),
  },
  (t) => [
    primaryKey({ name: "api_usage_pkey", columns: [t.apiKeyId, t.windowStart] }),
    index("api_usage_office_window_idx").on(t.officeId, t.windowStart),
    check("api_usage_request_count_check", sql`${t.requestCount} >= 0`),
  ],
)

/**
 * Token of a Domínio local connector of an office (ADR 014, DOM-03.1). Issued only by exchanging a
 * pairing code; only an HMAC-SHA-256 of the token is stored (`secret_hash`, hex), and `lookup_id`
 * is its public part. Tokens are revoked, never deleted by the API (0025_connector_tokens.sql).
 */
export const connectorTokens = pgTable(
  "connector_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    name: text("name").notNull(),
    lookupId: char("lookup_id", { length: 12 }).notNull(),
    secretHash: text("secret_hash").notNull(),
    /** Connector version that paired, e.g. `1.4.0`. */
    connectorVersion: text("connector_version").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
    /** The token this one replaced (rotation); no foreign key, like `api_keys.rotated_from_id`. */
    rotatedFromId: uuid("rotated_from_id"),
  },
  (t) => [
    unique("connector_tokens_lookup_id_key").on(t.lookupId),
    index("connector_tokens_office_id_idx").on(t.officeId),
    check("connector_tokens_name_check", sql`char_length(${t.name}) between 1 and 100`),
    check("connector_tokens_lookup_id_check", sql`${t.lookupId} ~ '^[0-9a-f]{12}$'`),
    check("connector_tokens_secret_hash_check", sql`${t.secretHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "connector_tokens_version_check",
      sql`${t.connectorVersion} ~ '^[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}$'`,
    ),
  ],
)

/**
 * Short-lived, single-use pairing code shown in the web app and typed into the connector
 * (DOM-03.1). Only its HMAC is stored. `replaces_token_id` is set when the code rotates a token:
 * the exchange revokes that token in the same transaction.
 */
export const connectorPairingCodes = pgTable(
  "connector_pairing_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    name: text("name").notNull(),
    codeHash: text("code_hash").notNull(),
    replacesTokenId: uuid("replaces_token_id").references(() => connectorTokens.id),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [
    unique("connector_pairing_codes_code_hash_key").on(t.codeHash),
    index("connector_pairing_codes_office_id_idx").on(t.officeId),
    check("connector_pairing_codes_name_check", sql`char_length(${t.name}) between 1 and 100`),
    check("connector_pairing_codes_code_hash_check", sql`${t.codeHash} ~ '^[0-9a-f]{64}$'`),
    check("connector_pairing_codes_expiry_check", sql`${t.expiresAt} > ${t.createdAt}`),
  ],
)

export const SIMULATION_SCENARIOS = [
  "simples_nacional",
  "simples_hybrid",
  "lucro_presumido",
  "lucro_real",
] as const
export type SimulationScenario = (typeof SIMULATION_SCENARIOS)[number]
export const SIMULATION_STATUSES = ["done", "failed"] as const
export type SimulationStatus = (typeof SIMULATION_STATUSES)[number]

/**
 * Stored simulation of a client (RF-04 to RF-06, BE-02.4). Immutable once written: reopening it
 * shows the same numbers, with the engine tags and rule table versions that produced them.
 * `result` holds the orchestrator output with decimals as text (0021_simulations.sql).
 */
export const simulations = pgTable(
  "simulations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    profileVersion: integer("profile_version").notNull(),
    scenarios: text("scenarios").array().$type<SimulationScenario[]>().notNull(),
    fromYear: integer("from_year").notNull(),
    toYear: integer("to_year").notNull(),
    label: text("label"),
    status: text("status").$type<SimulationStatus>().notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    engineTags: text("engine_tags").array().notNull(),
    ruleVersions: text("rule_versions").array().notNull(),
    provisional: boolean("provisional").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("simulations_client_created_idx").on(t.clientId, t.createdAt),
    clientOfficeFk("simulations", t),
    check("simulations_label_check", sql`char_length(${t.label}) between 1 and 120`),
    check(
      "simulations_years_check",
      sql`${t.fromYear} between 2026 and ${t.toYear} and ${t.toYear} <= 2033`,
    ),
    check(
      "simulations_scenarios_check",
      sql`cardinality(${t.scenarios}) > 0 and ${t.scenarios} <@ array[${inList(SIMULATION_SCENARIOS)}]::text[]`,
    ),
    check("simulations_status_check", sql`${t.status} in (${inList(SIMULATION_STATUSES)})`),
  ],
)

/**
 * Read-only link to one stored simulation for the business owner (RF-09, BE-02.6). Only the
 * SHA-256 of the random token is stored; the public read goes through
 * `public.simulation_by_share_token()` (0024_simulation_share_links.sql), which ignores expired and
 * revoked links. Links are revoked, never deleted by the API; they go away with their simulation.
 */
export const simulationShareLinks = pgTable(
  "simulation_share_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id),
    clientId: uuid("client_id")
      .notNull()
      .references(() => clients.id, { onDelete: "cascade" }),
    simulationId: uuid("simulation_id")
      .notNull()
      .references(() => simulations.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdBy: uuid("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by"),
  },
  (t) => [
    unique("simulation_share_links_token_hash_key").on(t.tokenHash),
    index("simulation_share_links_simulation_id_idx").on(t.simulationId),
    clientOfficeFk("simulation_share_links", t),
    check("simulation_share_links_token_hash_check", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check("simulation_share_links_expiry_check", sql`${t.expiresAt} > ${t.createdAt}`),
  ],
)

/** Paid add-on modules of an office (RF-25, ADR 013). */
export const OFFICE_MODULES = ["painel", "relatorios"] as const
export type OfficeModule = (typeof OFFICE_MODULES)[number]

/**
 * Module entitlement (BE-04.3): one row per office and enabled add-on; no row means disabled. The
 * API only reads it (0022_office_modules.sql grants SELECT only); rows are written by Thales with
 * docs/runbooks/office-modules.md until PNL-04.1 links them to the subscription.
 */
export const officeModules = pgTable(
  "office_modules",
  {
    officeId: uuid("office_id")
      .notNull()
      .references(() => offices.id, { onDelete: "cascade" }),
    module: text("module", { enum: OFFICE_MODULES }).notNull(),
    enabledAt: timestamp("enabled_at", { withTimezone: true }).notNull().defaultNow(),
    /** Why it was enabled (e.g. "backfill BE-04.3", "beta"); never fiscal data. */
    note: text("note"),
  },
  (t) => [
    primaryKey({ name: "office_modules_pkey", columns: [t.officeId, t.module] }),
    check("office_modules_module_check", sql`${t.module} in (${inList(OFFICE_MODULES)})`),
  ],
)
