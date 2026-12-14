/**
 * `ReformEngine` over packages/engine-client (MOT-03.2). It only maps the simulation profile to the
 * official engine's input and reads its totals back: CBS, IBS and IS are never computed here.
 *
 * Nominal rates (required by the engine from 2027-01-01) come from the law where the law fixes them
 * (IBS 2027-2028, transition tables) and otherwise from the engine's own open data, plus the CBS
 * adjustment of the transition tables (ADR 005).
 */
import type Decimal from "decimal.js"
import type {
  Aliquota,
  EngineResult,
  RegimeGeralInput,
  RegimeGeralResult,
  RegimeRegularClient,
  SimplesNacionalClient,
} from "@trs/engine-client"
import { dec, transitionRules, type TransitionRules } from "@trs/tax-legacy"
import type {
  EngineItemMemory,
  EngineTaxMemory,
  ReformEngine,
  ReformMemory,
  ReformRequest,
  ReformTaxes,
} from "./simulate.js"

export interface ReformEngineClients {
  regimeRegular: RegimeRegularClient
  /** Not used yet: the Simples Nacional effective rates from 2027 are a pending decision. */
  simplesNacional?: SimplesNacionalClient
}

export const CBS_ADJUSTMENT_NOTICE =
  "Alíquota de referência da CBS reduzida em 0,1 p.p. em 2027 e 2028 (LC 214/2025, art. 347); a exceção dos combustíveis não é simulada."

interface NominalRates {
  cbs: Decimal
  ibsEstadual: Decimal
  ibsMunicipal: Decimal
}

type Result<T> = EngineResult<T>

export function createReformEngine(clients: ReformEngineClients): ReformEngine {
  const engine = clients.regimeRegular
  let tag: Promise<Result<string>> | undefined

  const engineTag = (): Promise<Result<string>> => {
    tag ??= engine.getVersion().then((r): Result<string> => {
      if (!r.ok) {
        tag = undefined
        return r
      }
      const version = r.value.versaoApp
      if (version === undefined || version === "") {
        tag = undefined
        return { ok: false, error: invalid("the engine version has no versaoApp") }
      }
      return { ok: true, value: version }
    })
    return tag
  }

  return {
    async calculate(request: ReformRequest): Promise<Result<ReformTaxes>> {
      if (request.regime !== "REGULAR") {
        throw new RangeError("Simples Nacional reform taxes are pending a decision (MOT-03.2)")
      }
      const version = await engineTag()
      if (!version.ok) return version

      const rules = transitionRules(request.date)
      const { municipalityCode, sales } = request.profile.reform
      const notices: string[] = []
      let rates: NominalRates | undefined
      // The engine forbids nominal rates before 2027 and requires them from then on.
      if (request.year >= 2027) {
        const resolved = await nominalRates(engine, rules, municipalityCode, notices)
        if (!resolved.ok) return resolved
        rates = resolved.value
      }

      const input: RegimeGeralInput = {
        id: `simulation-${String(request.year)}`,
        // Format version of the operation document, as in the engine's official examples.
        versao: "0.0.1",
        dhFatoGerador: `${request.date}T12:00:00-03:00`,
        municipio: Number(municipalityCode),
        uf: request.profile.uf,
        itens: sales.map((sale, index) => ({
          numero: index + 1,
          ...(sale.ncm === undefined ? {} : { ncm: sale.ncm }),
          ...(sale.nbs === undefined ? {} : { nbs: sale.nbs }),
          cst: sale.cst,
          cClassTrib: sale.cClassTrib,
          baseCalculo: sale.amount,
          ...(rates === undefined ? {} : { aliquotasNominais: rates }),
        })),
      }
      const calculated = await engine.calculateRegimeGeral(input)
      if (!calculated.ok) return calculated

      const totals = calculated.value.total?.tribCalc
      const zero = dec("0")
      return {
        ok: true,
        value: {
          cbs: totals?.IBSCBSTot?.gCBS?.vCBS ?? zero,
          ibs: totals?.IBSCBSTot?.gIBS?.vIBS ?? zero,
          is: totals?.ISTot?.vIS ?? zero,
          engineTag: version.value,
          provisional: rules.cbs.value.provisional || rules.ibs.value.provisional,
          notices,
          memory: engineMemory(calculated.value),
        },
      }
    },
  }
}

/**
 * The engine's own base, rates and calculation memory, copied as published (MOT-03.2c). A line
 * rate is kept only when every item publishes the same one; the IBS rate is published split in
 * state and municipal parts, so its line rate stays null. Nothing is summed or recomputed.
 */
export function engineMemory(result: RegimeGeralResult): ReformMemory {
  const items: EngineItemMemory[] = (result.objetos ?? []).map((o) => {
    const ibscbs = o.tribCalc?.IBSCBS
    const g = ibscbs?.gIBSCBS
    const is = o.tribCalc?.IS
    const memo = ibscbs?.memoriaCalculo
    return {
      item: o.nObj ?? null,
      base: g?.vBC ?? null,
      cbsRate: g?.gCBS?.pCBS ?? null,
      ibsStateRate: g?.gIBSUF?.pIBSUF ?? null,
      ibsMunicipalRate: g?.gIBSMun?.pIBSMun ?? null,
      isBase: is?.vBCIS ?? null,
      isRate: is?.pIS ?? null,
      calculation:
        memo === undefined
          ? null
          : {
              ...(memo.cbs === undefined ? {} : { cbs: memo.cbs }),
              ...(memo.ibsUF === undefined ? {} : { ibsUF: memo.ibsUF }),
              ...(memo.ibsMun === undefined ? {} : { ibsMun: memo.ibsMun }),
            },
      isCalculation: is?.memoriaCalculo ?? null,
    }
  })
  const totalBase = result.total?.tribCalc?.IBSCBSTot?.vBCIBSCBS ?? null
  const only = items.length === 1 ? items[0] : undefined
  const is: EngineTaxMemory = {
    base: only?.isBase ?? null,
    rate: only === undefined ? null : only.isRate,
  }
  return {
    cbs: { base: totalBase, rate: same(items.map((i) => i.cbsRate)) },
    ibs: { base: totalBase, rate: null },
    is,
    items,
  }
}

/** The value every item publishes, or null when any differs or is missing. */
function same(values: readonly (Decimal | null)[]): Decimal | null {
  const [first] = values
  if (first === undefined || first === null) return null
  return values.every((v) => v !== null && v.equals(first)) ? first : null
}

async function nominalRates(
  engine: RegimeRegularClient,
  rules: TransitionRules,
  municipalityCode: string,
  notices: string[],
): Promise<Result<NominalRates>> {
  const date = rules.date
  const cbsRule = rules.cbs.value
  const ibsRule = rules.ibs.value

  let cbs: Decimal
  if (cbsRule.mode === "STATUTORY") cbs = cbsRule.rate
  else {
    const uniao = await engine.getAliquotaUniao(date)
    const rate = uniao.ok ? applied(uniao.value) : uniao
    if (!rate.ok) return rate
    cbs = rate.value.plus(cbsRule.adjustmentPercentagePoints)
    if (!cbsRule.adjustmentPercentagePoints.isZero()) notices.push(CBS_ADJUSTMENT_NOTICE)
  }

  if (ibsRule.mode === "STATUTORY") {
    return {
      ok: true,
      value: { cbs, ibsEstadual: ibsRule.stateRate, ibsMunicipal: ibsRule.municipalRate },
    }
  }
  // The first two digits of the IBGE municipality code are the state's IBGE code.
  const [uf, mun] = await Promise.all([
    engine.getAliquotaUf(Number(municipalityCode.slice(0, 2)), date),
    engine.getAliquotaMunicipio(Number(municipalityCode), date),
  ])
  const state = uf.ok ? applied(uf.value) : uf
  if (!state.ok) return state
  const municipal = mun.ok ? applied(mun.value) : mun
  if (!municipal.ok) return municipal
  return { ok: true, value: { cbs, ibsEstadual: state.value, ibsMunicipal: municipal.value } }
}

/**
 * The rate the engine publishes for a date: its own rate replaces, adds to or subtracts from the
 * reference rate, as `formaAplicacao` says (engine open data, AliquotaDadosAbertosOutput).
 */
function applied(rate: Aliquota): Result<Decimal> {
  const reference = rate.aliquotaReferencia
  if (reference === undefined) {
    return { ok: false, error: invalid("the engine has no reference rate for the date") }
  }
  const own = rate.aliquotaPropria
  if (own === undefined || rate.formaAplicacao === undefined) return { ok: true, value: reference }
  switch (rate.formaAplicacao) {
    case "SUBSTITUICAO":
      return { ok: true, value: own }
    case "ACRESCIMO":
      return { ok: true, value: reference.plus(own) }
    case "DECRESCIMO":
      return { ok: true, value: reference.minus(own) }
  }
}

function invalid(message: string) {
  return { kind: "invalid-response" as const, status: 200, message }
}
