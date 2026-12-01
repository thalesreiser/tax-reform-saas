"""Orchestration of the daily job with fakes: no database, Storage, dbt or Conta Azul."""

from __future__ import annotations

import uuid
from datetime import date
from pathlib import Path

import duckdb

from pipeline import job as job_mod
from pipeline.ingest import Resultado
from pipeline.storage import office_bucket

HOJE = date(2026, 12, 1)
OFFICE = uuid.UUID("00000000-0000-4000-8000-000000000001")
SEM_BUCKET = uuid.UUID("00000000-0000-4000-8000-000000000002")
ARQUIVO = {
    "tipo": "csv",
    "separador": ";",
    "kpis_ativos": ["receita"],
    "mapeamento_colunas": {
        "dt_vencimento": "Vencimento",
        "vl_lancamento": "Valor",
        "tp_lancamento": "Tipo",
        "nm_categoria": "Categoria",
    },
}
CONTA_AZUL = {"tipo": "contaazul", "kpis_ativos": ["receita"], "regime": "competencia"}
CSV = b"Vencimento;Valor;Tipo;Categoria\n05/11/2026;1.500,00;RECEITA;Vendas\n"


class FakeBanco:
    def __init__(self, mapeamentos, uploads):
        self._mapeamentos = mapeamentos
        self._uploads = uploads
        self.cargas: list[dict] = []
        self.falhas: list[dict] = []
        self.retencao: list[tuple[str, uuid.UUID]] = []
        self.quebrar_carga = False

    def escritorios(self):
        return list(self._mapeamentos)

    def mapeamentos(self, office_id):
        return self._mapeamentos[office_id]

    def upload_pendente(self, office_id, client_id):
        return self._uploads.get(client_id)

    def carregar(self, db: Path, office_id, client_id, **kwargs):
        if self.quebrar_carga:
            raise RuntimeError("load failed")
        with duckdb.connect(str(db), read_only=True) as con:
            linhas = con.execute("select count(*) from raw_financeiro").fetchone()[0]
        self.cargas.append({"client_id": client_id, "linhas": linhas, **kwargs})
        return uuid.uuid4()

    def registrar_falha(self, office_id, client_id, **kwargs):
        self.falhas.append({"client_id": client_id, **kwargs})

    def expurgar_execucoes(self, office_id):
        self.retencao.append(("runs", office_id))
        return 0

    def expirar_uploads(self, storage, office_id):
        self.retencao.append(("uploads", office_id))
        return 0


def _job(banco, storage, **kwargs):
    dbt_chamadas = []

    def dbt(db, trabalho, regime, hoje):
        assert db.exists() and db.parent == trabalho
        dbt_chamadas.append(regime)

    job = job_mod.Job(banco, storage, HOJE, dbt=dbt, log=lambda _: None, **kwargs)
    return job, dbt_chamadas


def test_upload_flows_through_ingest_dbt_and_load(fake_storage):
    client = uuid.uuid4()
    upload = job_mod.Upload(uuid.uuid4(), f"{client}/u.csv")
    fake_storage.objects[office_bucket(str(OFFICE))] = {upload.storage_path: CSV}
    banco = FakeBanco({OFFICE: [(client, ARQUIVO)]}, {client: upload})
    job, dbt = _job(banco, fake_storage)

    relatorio = job.executar()

    assert relatorio.sucesso == 1 and relatorio.falha == 0
    assert dbt == ["caixa"]
    [carga] = banco.cargas
    assert carga["linhas"] == 1
    assert carga["source"] == "upload" and carga["upload_id"] == upload.id
    assert carga["reference_date"] == HOJE
    assert banco.retencao == [("runs", OFFICE), ("uploads", OFFICE)]


def test_conta_azul_uses_the_connector(fake_storage):
    client = uuid.uuid4()
    fake_storage.objects[office_bucket(str(OFFICE))] = {}
    banco = FakeBanco({OFFICE: [(client, CONTA_AZUL)]}, {})
    lidos = []

    def conta_azul(office_id, hoje):
        lidos.append(office_id)
        return Resultado(colunas=["dt_vencimento"], linhas=[(HOJE,)])

    job, dbt = _job(banco, fake_storage, conta_azul=conta_azul)
    job.executar()

    assert lidos == [OFFICE]
    assert dbt == ["competencia"]
    assert banco.cargas[0]["source"] == "conta_azul"
    assert banco.cargas[0]["upload_id"] is None


def test_no_pending_upload_is_skipped(fake_storage):
    fake_storage.objects[office_bucket(str(OFFICE))] = {}
    banco = FakeBanco({OFFICE: [(uuid.uuid4(), ARQUIVO)]}, {})
    job, dbt = _job(banco, fake_storage)

    relatorio = job.executar()

    assert relatorio.sem_dados == 1 and dbt == [] and banco.cargas == [] and banco.falhas == []


def test_failure_is_recorded_separately_and_other_clients_continue(fake_storage):
    ruim, bom = uuid.uuid4(), uuid.uuid4()
    upload_ruim = job_mod.Upload(uuid.uuid4(), f"{ruim}/u.csv")
    upload_bom = job_mod.Upload(uuid.uuid4(), f"{bom}/u.csv")
    fake_storage.objects[office_bucket(str(OFFICE))] = {
        upload_ruim.storage_path: b"Outra;Coluna\n1;2\n",
        upload_bom.storage_path: CSV,
    }
    banco = FakeBanco(
        {OFFICE: [(ruim, ARQUIVO), (bom, ARQUIVO)]}, {ruim: upload_ruim, bom: upload_bom}
    )
    job, _ = _job(banco, fake_storage)

    relatorio = job.executar()

    assert relatorio.falha == 1 and relatorio.sucesso == 1
    [falha] = banco.falhas
    assert falha["client_id"] == ruim and falha["upload_id"] == upload_ruim.id
    assert falha["erro"].startswith("ArquivoInvalidoError")
    assert [c["client_id"] for c in banco.cargas] == [bom]


def test_dbt_or_load_failure_is_recorded(fake_storage):
    client = uuid.uuid4()
    upload = job_mod.Upload(uuid.uuid4(), f"{client}/u.csv")
    fake_storage.objects[office_bucket(str(OFFICE))] = {upload.storage_path: CSV}
    banco = FakeBanco({OFFICE: [(client, ARQUIVO)]}, {client: upload})
    banco.quebrar_carga = True
    job, _ = _job(banco, fake_storage)

    assert job.executar().falha == 1
    assert banco.falhas[0]["erro"] == "RuntimeError: load failed"


def test_office_without_bucket_skips_uploads_and_file_retention(fake_storage):
    banco = FakeBanco({SEM_BUCKET: [(uuid.uuid4(), ARQUIVO)]}, {})
    job, _ = _job(banco, fake_storage)

    relatorio = job.executar()

    assert relatorio.escritorios_sem_bucket == [SEM_BUCKET]
    assert relatorio.sem_dados == 1
    assert banco.retencao == [("runs", SEM_BUCKET)]


def test_invalid_mapping_is_a_recorded_failure(fake_storage):
    fake_storage.objects[office_bucket(str(OFFICE))] = {}
    banco = FakeBanco({OFFICE: [(uuid.uuid4(), {"tipo": "outro"})]}, {})
    job, _ = _job(banco, fake_storage)

    assert job.executar().falha == 1
    assert banco.falhas[0]["erro"].startswith("MapeamentoInvalidoError")


def test_dbt_never_receives_secrets(monkeypatch, tmp_path):
    capturado = {}

    def run(comando, env, **kwargs):
        capturado["env"] = env
        return type("R", (), {"returncode": 0})()

    for nome in job_mod.SEGREDOS:
        monkeypatch.setenv(nome, "fake-secret")
    monkeypatch.setattr(job_mod.subprocess, "run", run)
    job_mod.rodar_dbt(tmp_path / "x.duckdb", tmp_path, "caixa", HOJE)

    assert not set(job_mod.SEGREDOS) & set(capturado["env"])
    assert capturado["env"]["PAINEL_DUCKDB"] == str(tmp_path / "x.duckdb")


def test_escrever_saidas_writes_counts_only(tmp_path: Path) -> None:
    saida = tmp_path / "github_output"
    saida.write_text("configured=true\n", encoding="utf-8")
    relatorio = job_mod.Relatorio(sucesso=3, falha=1, sem_dados=2, escritorios_sem_bucket=[OFFICE])
    job_mod.escrever_saidas(relatorio, str(saida))
    assert saida.read_text(encoding="utf-8").splitlines() == [
        "configured=true",
        "succeeded=3",
        "failed=1",
        "without_data=2",
        "retention_errors=0",
    ]
    assert str(OFFICE) not in saida.read_text(encoding="utf-8")


def test_escrever_saidas_without_github_output_does_nothing() -> None:
    job_mod.escrever_saidas(job_mod.Relatorio(), None)
