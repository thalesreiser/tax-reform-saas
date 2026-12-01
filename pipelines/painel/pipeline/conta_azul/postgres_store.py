"""``TokenStore`` on ``conta_azul_connections`` (ADR 011), as the ``trs_job`` role.

Each call binds the office (``app.office_id``, as ``withOffice()`` in apps/api), so row-level
security applies. ``load`` takes ``SELECT ... FOR UPDATE`` on the office's row: when the access
token is still fresh the lock is released at once; when it needs a refresh, the transaction stays
open until ``save`` (or ``release``), so two runs never rotate the same refresh token concurrently.
The encryption key is read at call time (``token_crypto.current_key``).
"""

from __future__ import annotations

import os
from collections.abc import Callable
from datetime import datetime, timedelta

import psycopg

from pipeline.conta_azul.auth import TokenSet, _utcnow
from pipeline.conta_azul.token_crypto import current_key, decrypt_tokens, encrypt_tokens

ENV_DSN = "PAINEL_DATABASE_URL"
JOB_ROLE = "trs_job"


class PostgresTokenStore:
    def __init__(
        self,
        dsn: str | None = None,
        refresh_margin: timedelta = timedelta(minutes=5),
        clock: Callable[[], datetime] = _utcnow,
    ) -> None:
        self._dsn = dsn
        self._refresh_margin = refresh_margin
        self._clock = clock
        # Open transactions holding an office's row lock between load and save.
        self._locked: dict[str, psycopg.Connection] = {}

    def _connect(self, office_id: str) -> psycopg.Connection:
        dsn = self._dsn or os.environ.get(ENV_DSN)
        if not dsn:
            raise RuntimeError(f"{ENV_DSN} is not set")
        conn = psycopg.connect(dsn)
        with conn.cursor() as cur:
            cur.execute("select pg_catalog.set_config('app.office_id', %s, true)", (office_id,))
            cur.execute(f"set local role {JOB_ROLE}")
        return conn

    def _lock_row(self, conn: psycopg.Connection, office_id: str) -> tuple | None:
        with conn.cursor() as cur:
            cur.execute(
                "select token_ciphertext, token_key_version, token_expires_at"
                " from conta_azul_connections where office_id = %s for update",
                (office_id,),
            )
            return cur.fetchone()

    def load(self, office_id: str) -> TokenSet | None:
        self.release(office_id)
        conn = self._connect(office_id)
        try:
            row = self._lock_row(conn, office_id)
            if row is None or row[0] is None:
                conn.rollback()
                conn.close()
                return None
            ciphertext, key_version, expires_at = row
            access, refresh = decrypt_tokens(office_id, ciphertext, key_version, current_key())
        except BaseException:
            conn.rollback()
            conn.close()
            raise
        if expires_at - self._refresh_margin > self._clock():
            conn.commit()
            conn.close()
        else:
            self._locked[office_id] = conn
        return TokenSet(access_token=access, refresh_token=refresh, expires_at=expires_at)

    def save(self, office_id: str, tokens: TokenSet) -> None:
        conn = self._locked.pop(office_id, None)
        try:
            if conn is None:  # a retry after a failed save, or a save without load
                conn = self._connect(office_id)
                self._lock_row(conn, office_id)
            key = current_key()
            envelope = encrypt_tokens(office_id, tokens.access_token, tokens.refresh_token, key)
            with conn.cursor() as cur:
                cur.execute(
                    "update conta_azul_connections set token_ciphertext = %s,"
                    " token_key_version = %s, token_expires_at = %s, updated_at = now()"
                    " where office_id = %s",
                    (envelope, key.version, tokens.expires_at, office_id),
                )
                if cur.rowcount != 1:
                    raise RuntimeError(f"office {office_id}: no Conta Azul connection row")
            conn.commit()
        except BaseException:
            if conn is not None:
                conn.rollback()
            raise
        finally:
            if conn is not None:
                conn.close()

    def release(self, office_id: str) -> None:
        """Drop the row lock taken by ``load`` without saving (refresh failed)."""
        conn = self._locked.pop(office_id, None)
        if conn is not None:
            conn.rollback()
            conn.close()
