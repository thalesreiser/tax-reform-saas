import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { decryptTokens, encryptTokens } from "../../src/conta-azul/token-crypto.js"
import { withOffice } from "../../src/db/client.js"
import { contaAzulConnections } from "../../src/db/schema.js"
import { type TestDatabase, createOffice, setupTestDatabase } from "./database.js"

// FAKE key and fictional tokens only.
const key = { key: Buffer.alloc(32, 0x2a), version: 1 }
const tokens = { accessToken: "fake-access-it", refreshToken: "fake-refresh-it" }
let db: TestDatabase
let officeA: string
let officeB: string

beforeAll(async () => {
  db = await setupTestDatabase()
  officeA = await createOffice(db.app, "Escritório Token A")
  officeB = await createOffice(db.app, "Escritório Token B")
})

afterAll(async () => {
  await db.close()
})

describe("conta_azul_connections token columns", () => {
  it("stores an envelope that only its office reads back", async () => {
    const encrypted = encryptTokens(officeA, tokens, key)
    await withOffice(db.app, officeA, (tx) =>
      tx.insert(contaAzulConnections).values({
        officeId: officeA,
        status: "connected",
        tokenCiphertext: encrypted.ciphertext,
        tokenKeyVersion: encrypted.keyVersion,
        tokenExpiresAt: new Date("2030-01-01T00:00:00Z"),
      }),
    )
    const [row] = await withOffice(db.app, officeA, (tx) =>
      tx.select().from(contaAzulConnections).where(eq(contaAzulConnections.officeId, officeA)),
    )
    expect(row?.tokenCiphertext).not.toContain(tokens.refreshToken)
    const stored = { ciphertext: row?.tokenCiphertext ?? "", keyVersion: row?.tokenKeyVersion ?? 0 }
    expect(decryptTokens(officeA, stored, key)).toEqual(tokens)

    const forB = await withOffice(db.app, officeB, (tx) => tx.select().from(contaAzulConnections))
    expect(forB).toEqual([])
  })

  it("refuses a partial token triple", async () => {
    const insert = withOffice(db.app, officeB, (tx) =>
      tx.execute(
        sql`insert into conta_azul_connections (office_id, token_ciphertext) values (${officeB}, 'x')`,
      ),
    )
    await expect(insert).rejects.toThrow()
  })
})
