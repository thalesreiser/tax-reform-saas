"""Daily refresh job of the financial dashboard (PNL-02.3, ADR 010 and ADR 011).

Usage: ``python -m pipeline.job`` (the ``painel-refresh`` workflow).

For each office with the dashboard in use and each of its client mappings: pick the source (the
latest upload, when still ``pending``, from the office's bucket; or Conta Azul with the office's
tokens), work in a temporary directory deleted afterwards, run ingest -> dbt build (DuckDB) ->
load. The load replaces the client's marts and marks the upload ``processed`` in one transaction;
on any failure that transaction is rolled back and the run is recorded as ``failed`` (and the
upload marked ``failed``) in a second transaction. Then retention runs for the office: refresh
runs older than 90 days and raw files past ``retain_until``.

Output: ids and counts only, never file contents, client data, tokens or connection strings.
"""

from __future__ import annotations

import json
import os
import subprocess
import tempfile
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from zoneinfo import ZoneInfo

import duckdb

from pipeline import carregar, ingest, retencao
from pipeline.mapeamento import MapeamentoArquivo, MapeamentoContaAzul, load_mapeamento
from pipeline.storage import Storage, office_bucket
from pipeline.uploads import como_job, expirar_uploads, listar_escritorios

DBT_DIR = Path(__file__).resolve().parents[1] / "dbt"
FUSO = ZoneInfo("America/Sao_Paulo")
# Never handed to dbt: it only needs the DuckDB path.
SEGREDOS = (
    carregar.ENV_DSN,
    "SUPABASE_SERVICE_ROLE_KEY",
    "CONTA_AZUL_CLIENT_ID",
    "CONTA_AZUL_CLIENT_SECRET",
    "CONTA_AZUL_TOKEN_KEY",
)
MAX_ERRO = 500


@dataclass(frozen=True)
class Upload:
    id: uuid.UUID
    storage_path: str


@dataclass
class Relatorio:
    sucesso: int = 0
    falha: int = 0
    sem_dados: int = 0
    erros_retencao: int = 0
    escritorios_sem_bucket: list[uuid.UUID] = field(default_factory=list)


class Banco:
    """Postgres side of the job on one psycopg connection, always as ``trs_job``."""

    def __init__(self, conn: Any) -> None:
        self.conn = conn

    def escritorios(self) -> list[uuid.UUID]:
        return listar_escritorios(self.conn)

    def mapeamentos(self, office_id: uuid.UUID) -> list[tuple[uuid.UUID, dict]]:
        with como_job(self.conn, office_id) as cur:
            cur.execute(
                "select client_id, config from dashboard_client_mappings order by client_id"
            )
            return cur.fetchall()

    def upload_pendente(self, office_id: uuid.UUID, client_id: uuid.UUID) -> Upload | None:
        """The client's latest upload when it is still pending; older pending ones are stale."""
        with como_job(self.conn, office_id) as cur:
            cur.execute(
                "select id, storage_path, status from dashboard_uploads"
                " where client_id = %s and status <> 'expired'"
                " order by created_at desc, id desc limit 1",
                (client_id,),
            )
            row = cur.fetchone()
        return Upload(row[0], row[1]) if row and row[2] == "pending" else None

    def carregar(self, db: Path, office_id, client_id, **kwargs: Any) -> uuid.UUID:
        with duckdb.connect(str(db), read_only=True) as con:
            dados = carregar.ler_marts(con)
        return carregar.gravar(self.conn, dados, office_id, client_id, **kwargs)

    def registrar_falha(
        self, office_id, client_id, *, source: str, upload_id, reference_date, erro: str
    ) -> None:
        with como_job(self.conn, office_id) as cur:
            cur.execute(
                "insert into dashboard_refresh_runs (office_id, client_id, source, upload_id,"
                " status, reference_date, started_at, finished_at, error)"
                " values (%s, %s, %s, %s, 'failed', %s, now(), now(), %s)",
                (office_id, client_id, source, upload_id, reference_date, erro),
            )
            if upload_id is not None:
                cur.execute(
                    "update dashboard_uploads set status = 'failed' where id = %s", (upload_id,)
                )

    def expurgar_execucoes(self, office_id: uuid.UUID) -> int:
        return retencao.expurgar(self.conn, office_id)

    def expirar_uploads(self, storage: Storage, office_id: uuid.UUID) -> int:
        return expirar_uploads(self.conn, storage, office_id)


def cliente_arquivo(mapa: MapeamentoArquivo, arquivo: str) -> Any:
    """The attributes ``ingest.ler_cliente`` reads, built from a stored mapping."""
    colunas = {k: v for k, v in mapa.mapeamento_colunas.model_dump().items() if v is not None}
    fonte = SimpleNamespace(
        tipo=mapa.tipo,
        arquivos=[arquivo],
        mapeamento_colunas=colunas,
        separador=mapa.separador,
        aba=mapa.aba,
        encoding=mapa.encoding,
    )
    return SimpleNamespace(template="financeiro", fonte=fonte)


def rodar_dbt(db: Path, trabalho: Path, regime: str, hoje: date) -> None:
    env = {k: v for k, v in os.environ.items() if k not in SEGREDOS}
    env["PAINEL_DUCKDB"] = str(db)
    variaveis = json.dumps({"dt_referencia": hoje.isoformat(), "regime": regime})
    comando = ["dbt", "build", "--project-dir", str(DBT_DIR), "--profiles-dir", str(DBT_DIR)]
    comando += ["--target-path", str(trabalho / "target"), "--log-path", str(trabalho / "logs")]
    comando += ["--select", "tag:financeiro", "tag:comum", "--vars", variaveis]
    # Output captured and dropped: test failures may show client values.
    resultado = subprocess.run(comando, env=env, capture_output=True, check=False)
    if resultado.returncode != 0:
        raise RuntimeError(f"dbt build failed (exit {resultado.returncode})")


def ler_conta_azul(office_id: uuid.UUID, hoje: date) -> ingest.Resultado:
    from pipeline.conta_azul.auth import TokenProvider
    from pipeline.conta_azul.client import ContaAzulClient
    from pipeline.conta_azul.mapeamento import ler_conta_azul as ler
    from pipeline.conta_azul.postgres_store import PostgresTokenStore

    provider = TokenProvider(str(office_id), PostgresTokenStore())
    with ContaAzulClient(provider) as cliente:
        return ler(cliente, hoje)


def _erro(exc: BaseException) -> str:
    return f"{type(exc).__name__}: {exc}"[:MAX_ERRO]


@dataclass
class Job:
    banco: Any
    storage: Storage
    hoje: date
    conta_azul: Callable[[uuid.UUID, date], ingest.Resultado] = ler_conta_azul
    dbt: Callable[[Path, Path, str, date], None] = rodar_dbt
    log: Callable[[str], None] = print
    relatorio: Relatorio = field(default_factory=Relatorio)

    def executar(self) -> Relatorio:
        for office_id in self.banco.escritorios():
            tem_bucket = self.storage.bucket_exists(office_bucket(str(office_id)))
            if not tem_bucket:
                self.relatorio.escritorios_sem_bucket.append(office_id)
            for client_id, config in self.banco.mapeamentos(office_id):
                self._cliente(office_id, client_id, config, tem_bucket)
            self._retencao(office_id, tem_bucket)
        r = self.relatorio
        self.log(
            f"refresh: {r.sucesso} succeeded, {r.falha} failed, {r.sem_dados} without new data;"
            f" retention errors: {r.erros_retencao}"
        )
        return r

    def _cliente(self, office_id, client_id, config: dict, tem_bucket: bool) -> None:
        source, upload = "upload", None
        try:
            mapa = load_mapeamento(config)
            if isinstance(mapa, MapeamentoContaAzul):
                source = "conta_azul"
            else:
                upload = self.banco.upload_pendente(office_id, client_id) if tem_bucket else None
                if upload is None:
                    self.relatorio.sem_dados += 1
                    return
            with tempfile.TemporaryDirectory(prefix="painel-") as tmp:
                trabalho = Path(tmp)
                db = trabalho / "painel.duckdb"
                if upload is None:
                    resultado = self.conta_azul(office_id, self.hoje)
                else:
                    resultado = self._ler_upload(office_id, mapa, upload, trabalho)
                ingest.gravar(resultado, "financeiro", db, trabalho / "rejeitados.csv")
                self.dbt(db, trabalho, mapa.regime, self.hoje)
                run_id = self.banco.carregar(
                    db,
                    office_id,
                    client_id,
                    source=source,
                    reference_date=self.hoje,
                    regime=mapa.regime,
                    upload_id=upload.id if upload else None,
                )
            self.relatorio.sucesso += 1
            self.log(f"office {office_id} client {client_id}: run {run_id} succeeded")
        except Exception as exc:  # one client's failure never stops the others
            self.relatorio.falha += 1
            self.log(f"office {office_id} client {client_id}: failed ({type(exc).__name__})")
            try:  # second transaction: the load's was rolled back
                self.banco.registrar_falha(
                    office_id,
                    client_id,
                    source=source,
                    upload_id=upload.id if upload else None,
                    reference_date=self.hoje,
                    erro=_erro(exc),
                )
            except Exception as falha:
                self.log(
                    f"office {office_id} client {client_id}: failure not recorded"
                    f" ({type(falha).__name__})"
                )

    def _ler_upload(self, office_id, mapa, upload: Upload, trabalho: Path) -> ingest.Resultado:
        if not isinstance(mapa, MapeamentoArquivo):
            raise TypeError("mapping is not a file mapping")
        nome = "arquivo" + Path(upload.storage_path).suffix.lower()
        self.storage.download(office_bucket(str(office_id)), upload.storage_path, trabalho / nome)
        return ingest.ler_cliente(cliente_arquivo(mapa, nome), trabalho)

    def _retencao(self, office_id: uuid.UUID, tem_bucket: bool) -> None:
        try:
            self.banco.expurgar_execucoes(office_id)
            if tem_bucket:
                self.banco.expirar_uploads(self.storage, office_id)
            else:
                self.log(f"office {office_id}: bucket missing, raw-file retention skipped")
        except Exception as exc:
            self.relatorio.erros_retencao += 1
            self.log(f"office {office_id}: retention failed ({type(exc).__name__})")


def escrever_saidas(relatorio: Relatorio, caminho: str | None) -> None:
    """Counts only (never ids or client data) as step outputs for the failure alert (PNL-02.4)."""
    if not caminho:
        return
    with open(caminho, "a", encoding="utf-8") as saida:
        saida.write(
            f"succeeded={relatorio.sucesso}\nfailed={relatorio.falha}\n"
            f"without_data={relatorio.sem_dados}\nretention_errors={relatorio.erros_retencao}\n"
        )


def main() -> int:
    import psycopg

    from pipeline.storage import SupabaseStorage

    dsn = os.environ.get(carregar.ENV_DSN)
    if not dsn:
        raise RuntimeError(f"{carregar.ENV_DSN} is not set")
    storage = SupabaseStorage()
    try:
        with psycopg.connect(dsn) as conn:
            hoje = datetime.now(FUSO).date()
            relatorio = Job(Banco(conn), storage, hoje).executar()
    finally:
        storage.close()
    escrever_saidas(relatorio, os.environ.get("GITHUB_OUTPUT"))
    return 0 if relatorio.falha == 0 and relatorio.erros_retencao == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
