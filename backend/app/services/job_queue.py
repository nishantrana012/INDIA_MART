import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Callable
from app.database.db import SessionLocal
from app.models.models import BackgroundJob

_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="flathunt-job")


def submit_background_job(
    user_id: int,
    job_type: str,
    total: int,
    worker_fn: Callable[[str], None],
) -> str:
    job_id = uuid.uuid4().hex
    db = SessionLocal()
    try:
        db.add(
            BackgroundJob(
                id=job_id,
                user_id=user_id,
                job_type=job_type,
                status="queued",
                progress=0,
                total=total,
            )
        )
        db.commit()
    finally:
        db.close()

    _executor.submit(worker_fn, job_id)
    return job_id


def update_job_status(
    job_id: str,
    status: str,
    progress: int = 0,
    result: dict | None = None,
    error: str | None = None,
) -> None:
    db = SessionLocal()
    try:
        job = db.query(BackgroundJob).filter(BackgroundJob.id == job_id).first()
        if job:
            job.status = status
            job.progress = progress
            if result is not None:
                job.result = result
            if error is not None:
                job.error = error
            db.commit()
    finally:
        db.close()
