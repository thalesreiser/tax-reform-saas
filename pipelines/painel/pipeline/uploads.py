"""Job-side access to offices and uploads (PNL-02.3), as the ``trs_job`` role.

Every statement but the office listing runs with ``app.office_id`` bound (as ``withOffice()`` in
apps/api), so row-level security limits it to that office. Retention of the raw files mirrors
``expireUploads`` in ``apps/api/src/dashboard/uploads.ts``.
"""

from __future__ import annotations

import uuid
from contextlib import contextmanager
from datetime import datetime
from typing import Any

from pipeline.carregar import JOB_ROLE
from pipeline.storage import Storage, office_bucket


@contextmanager
def como_job(conn: Any, office_id: uuid.UUID | None = None):
    """A transaction as ``trs_job``, bound to ``office_id`` when given; yields a cursor."""
    with conn.transaction(), conn.cursor() as cur:
        if office_id is not None:
            cur.execute(
                "select pg_catalog.set_config('app.office_id', %s, true)", (str(office_id),)
            )
        cur.execute(f"set local role {JOB_ROLE}")
        yield cur


def listar_escritorios(conn: Any) -> list[uuid.UUID]:
    """Offices with the dashboard in use (migration 0016); ids only."""
    with como_job(conn) as cur:
        cur.execute("select * from public.dashboard_job_office_ids()")
        return [row[0] for row in cur.fetchall()]


def expirar_uploads(
    conn: Any, storage: Storage, office_id: uuid.UUID, now: datetime | None = None
) -> int:
    """Delete the office's due raw files and mark them ``expired``; returns how many.

    The objects go first: if Storage fails, the transaction rolls back and the next run retries.
    """
    with como_job(conn, office_id) as cur:
        cur.execute(
            "select id, storage_path from dashboard_uploads"
            " where retain_until <= coalesce(%s, now())"
            " and status in ('pending', 'processed', 'failed') for update",
            (now,),
        )
        due = cur.fetchall()
        if not due:
            return 0
        storage.remove(office_bucket(str(office_id)), [path for _, path in due])
        cur.execute(
            "update dashboard_uploads set status = 'expired' where id = any(%s)",
            ([upload_id for upload_id, _ in due],),
        )
        return len(due)
