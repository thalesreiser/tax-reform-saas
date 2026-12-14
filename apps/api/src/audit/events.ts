import { sql } from "drizzle-orm"
import { z } from "zod"
import { OFFICE_ROLES } from "../auth/roles.js"
import type { OfficeTx } from "../db/client.js"
import {
  API_KEY_SCOPES,
  AUDIT_ACTIONS,
  type AuditAction,
  FISCAL_REGIMES,
  type AuditResourceType,
  auditEvents,
} from "../db/schema.js"

const role = z.enum(OFFICE_ROLES)
/**
 * Office fields better-auth or the office settings (BE-02.1) can update; only their names are
 * logged, never their values.
 */
export const OFFICE_FIELDS = [
  "name",
  "slug",
  "logo",
  "metadata",
  "cnpj",
  "contactEmail",
  "contactPhone",
  "brandColor",
] as const
/** Client fields a `client.updated` event may name. */
export const CLIENT_FIELDS = ["cnpj", "legalName", "tradeName", "notes"] as const
/** Fiscal profile fields a `client.fiscal_profile_updated` event may name (BE-02.3). */
export const PROFILE_FIELDS = [
  "regime",
  "simplesAnnex",
  "rbt12",
  "mainCnae",
  "secondaryCnaes",
  "uf",
  "municipalityCode",
  "revenue12m",
  "payroll12m",
  "salesMix",
  "creditablePurchases",
  "regimeConfirmation",
  "proLabore12m",
  "individualContributors12m",
  "ratPercent",
  "fap",
  "fpasCode",
  "cprbOption",
  "presumptionActivity",
  "accountingProfit12m",
  "irpjAdditions12m",
  "irpjExclusions12m",
  "irpjPriorLosses",
  "csllAdditions12m",
  "csllExclusions12m",
  "csllPriorLosses",
  "issRate",
  "stProducts",
  "stateBenefits",
] as const
const lineCount = z.number().int().min(0).max(1000)

/**
 * Allow-list of metadata per action. Only enums, ids and field names: no free text, so a name, an
 * e-mail, a CNPJ or a fiscal value can never be logged (tests/audit.test.ts enforces the shape).
 */
export const AUDIT_METADATA = {
  "office.created": z.strictObject({}),
  "office.updated": z.strictObject({ fields: z.array(z.enum(OFFICE_FIELDS)).min(1) }),
  "member.invited": z.strictObject({ role }),
  "member.invitation_canceled": z.strictObject({}),
  "member.invitation_resent": z.strictObject({}),
  "member.invitation_rejected": z.strictObject({}),
  "member.joined": z.strictObject({ role, invitationId: z.uuid().optional() }),
  "member.role_changed": z.strictObject({ from: role, to: role }),
  "member.removed": z.strictObject({ role }),
  "member.left": z.strictObject({ role }),
  "client.created": z.strictObject({}),
  "client.updated": z.strictObject({ fields: z.array(z.enum(CLIENT_FIELDS)).min(1) }),
  /** BE-05.1: an LGPD erasure also removed this many Storage files; no names, no CNPJ. */
  "client.deleted": z.strictObject({
    mode: z.enum(["erasure"]).optional(),
    storageObjects: z.number().int().min(0).optional(),
  }),
  /** Field names and line counts only; an empty list is the first save of an unchanged draft. */
  "client.fiscal_profile_updated": z.strictObject({
    fields: z.array(z.enum(PROFILE_FIELDS)),
    salesMixLines: lineCount,
    creditablePurchaseLines: lineCount,
    /** BE-02.3b; absent on events recorded before it. */
    stProductLines: lineCount.optional(),
    stateBenefitLines: lineCount.optional(),
  }),
  "client.regime_confirmed": z.strictObject({ regime: z.enum(FISCAL_REGIMES) }),
  /** The new version only; the mapping itself (source column names) is never logged. */
  "client.dashboard_mapping_updated": z.strictObject({ version: z.number().int().min(1) }),
  /** The upload id, type and size only; the file name and contents are never logged. */
  "client.dashboard_file_uploaded": z.strictObject({
    uploadId: z.uuid(),
    fileType: z.enum(["csv", "xlsx"]),
    sizeBytes: z.number().int().min(1),
  }),
  /** BE-03.1: the client and the scopes; never the key, its hash or its name (free text). */
  "api_key.created": z.strictObject({
    clientId: z.uuid(),
    scopes: z.array(z.enum(API_KEY_SCOPES)).min(1),
  }),
  /** The new key is the resource; the replaced key is revoked in the same transaction. */
  "api_key.rotated": z.strictObject({ clientId: z.uuid(), replacedKeyId: z.uuid() }),
  "api_key.revoked": z.strictObject({ clientId: z.uuid() }),
  /** BE-02.6: ids and the lifetime only; never the token or its hash. */
  "simulation.share_link_created": z.strictObject({
    clientId: z.uuid(),
    simulationId: z.uuid(),
    expiresInDays: z.number().int().min(1).max(366),
  }),
  "simulation.share_link_revoked": z.strictObject({ clientId: z.uuid(), simulationId: z.uuid() }),
  /**
   * DOM-03.1: ids and lifetimes only (the version is on the token row); never a code, a token, their hashes
   * or the name (free text). The resource of the pairing-code event is the code.
   */
  "connector.pairing_code_created": z.strictObject({
    replacesTokenId: z.uuid().optional(),
    expiresInMinutes: z.number().int().min(1).max(60),
  }),
  "connector.token_paired": z.strictObject({ pairingCodeId: z.uuid() }),
  /** The new token is the resource; the replaced token is revoked in the same transaction. */
  "connector.token_rotated": z.strictObject({ pairingCodeId: z.uuid(), replacedTokenId: z.uuid() }),
  "connector.token_revoked": z.strictObject({}),
} satisfies Record<AuditAction, z.ZodType>

/** The kind of resource each action is about; `resourceId` is that resource's id. */
export const AUDIT_RESOURCE_OF = {
  "office.created": "office",
  "office.updated": "office",
  "member.invited": "invitation",
  "member.invitation_canceled": "invitation",
  "member.invitation_resent": "invitation",
  "member.invitation_rejected": "invitation",
  "member.joined": "member",
  "member.role_changed": "member",
  "member.removed": "member",
  "member.left": "member",
  "client.created": "client",
  "client.updated": "client",
  "client.deleted": "client",
  "client.fiscal_profile_updated": "client",
  "client.regime_confirmed": "client",
  "client.dashboard_mapping_updated": "client",
  "client.dashboard_file_uploaded": "client",
  "api_key.created": "api_key",
  "api_key.rotated": "api_key",
  "api_key.revoked": "api_key",
  "simulation.share_link_created": "simulation_share_link",
  "simulation.share_link_revoked": "simulation_share_link",
  "connector.pairing_code_created": "connector_token",
  "connector.token_paired": "connector_token",
  "connector.token_rotated": "connector_token",
  "connector.token_revoked": "connector_token",
} as const satisfies Record<AuditAction, AuditResourceType>

const actorSchema = z.object({ userId: z.uuid(), role: role.nullable() }).nullable()

/** Who did it and in which request; `actor: null` for the system. */
export interface AuditContext {
  actor: z.input<typeof actorSchema>
  requestId: string | null
}

/** What happened, to which resource: one member per action, with that action's metadata. */
export type AuditRecord = {
  [A in AuditAction]: {
    action: A
    resourceId: string
    metadata: z.input<(typeof AUDIT_METADATA)[A]>
  }
}[AuditAction]

export type AuditEvent = AuditContext & AuditRecord

const eventSchema = z.object({
  action: z.enum(AUDIT_ACTIONS),
  resourceId: z.uuid(),
  requestId: z.uuid().nullable(),
  actor: actorSchema,
})

/** Validates the metadata of `action` against its allow-list; throws a ZodError otherwise. */
export function auditMetadata(action: AuditAction, metadata: unknown): Record<string, unknown> {
  return AUDIT_METADATA[action].parse(metadata)
}

/**
 * Writes one event in the transaction of the action it records, so both commit or roll back
 * together. The office is the one of the transaction (`withOffice`). Invalid events throw before
 * touching the database.
 */
export async function recordAudit(tx: OfficeTx, event: AuditEvent): Promise<void> {
  const { action, resourceId, requestId, actor } = eventSchema.parse(event)
  const metadata = auditMetadata(action, event.metadata)
  await tx.insert(auditEvents).values({
    officeId: sql`public.app_current_office_id()`,
    actorUserId: actor?.userId ?? null,
    actorRole: actor?.role ?? null,
    action,
    resourceType: AUDIT_RESOURCE_OF[action],
    resourceId,
    requestId,
    metadata,
  })
}
