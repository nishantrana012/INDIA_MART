import hashlib
import hmac
import os
import time
import uuid
from pathlib import Path
from typing import Optional, Tuple
from app.config import load_settings

ROOT_DIR = Path(__file__).resolve().parents[3]
LOCAL_OBJECT_DIR = ROOT_DIR / "data" / "object_store"

MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_DATA_BYTES = 5 * 1024 * 1024
MAX_PDF_BYTES = 15 * 1024 * 1024


def sniff_image_mime(data: bytes) -> Optional[str]:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def is_pdf_magic(data: bytes) -> bool:
    return data.lstrip().startswith(b"%PDF-")


def _sign_key(object_key: str, user_id: int, exp: int) -> str:
    settings = load_settings()
    msg = f"{object_key}:{user_id}:{exp}".encode("utf-8")
    return hmac.new(settings.auth_secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def create_signed_object_url(object_key: str, user_id: int, ttl_seconds: int = 300) -> str:
    settings = load_settings()
    if settings.storage_bucket:
        try:
            import boto3

            client = boto3.client(
                "s3",
                endpoint_url=os.getenv("STORAGE_ENDPOINT_URL") or None,
                aws_access_key_id=os.getenv("STORAGE_ACCESS_KEY"),
                aws_secret_access_key=os.getenv("STORAGE_SECRET_KEY"),
            )
            return client.generate_presigned_url(
                "get_object",
                Params={"Bucket": settings.storage_bucket, "Key": object_key},
                ExpiresIn=ttl_seconds,
            )
        except Exception:
            pass

    exp = int(time.time()) + ttl_seconds
    sig = _sign_key(object_key, user_id, exp)
    return f"/api/files/{object_key}?uid={user_id}&exp={exp}&sig={sig}"


def verify_signed_object_access(object_key: str, user_id: int, exp: int, sig: str) -> bool:
    if exp < int(time.time()):
        return False
    expected = _sign_key(object_key, user_id, exp)
    return hmac.compare_digest(expected, sig)


def save_object_bytes(data: bytes, extension: str, content_type: str) -> Tuple[str, Optional[Path]]:
    key = f"{uuid.uuid4().hex}{extension}"
    settings = load_settings()
    if settings.storage_bucket:
        import boto3

        client = boto3.client(
            "s3",
            endpoint_url=os.getenv("STORAGE_ENDPOINT_URL") or None,
            aws_access_key_id=os.getenv("STORAGE_ACCESS_KEY"),
            aws_secret_access_key=os.getenv("STORAGE_SECRET_KEY"),
        )
        client.put_object(
            Bucket=settings.storage_bucket,
            Key=key,
            Body=data,
            ContentType=content_type,
        )
        return key, None

    LOCAL_OBJECT_DIR.mkdir(parents=True, exist_ok=True)
    target = (LOCAL_OBJECT_DIR / key).resolve()
    target.write_bytes(data)
    return key, target


def read_object_bytes(object_key: str) -> Optional[bytes]:
    if "/" in object_key or ".." in object_key:
        return None
    settings = load_settings()
    if settings.storage_bucket:
        try:
            import boto3

            client = boto3.client(
                "s3",
                endpoint_url=os.getenv("STORAGE_ENDPOINT_URL") or None,
                aws_access_key_id=os.getenv("STORAGE_ACCESS_KEY"),
                aws_secret_access_key=os.getenv("STORAGE_SECRET_KEY"),
            )
            resp = client.get_object(Bucket=settings.storage_bucket, Key=object_key)
            return resp["Body"].read()
        except Exception:
            return None

    candidate = (LOCAL_OBJECT_DIR / object_key).resolve()
    if candidate.is_file() and candidate.parent == LOCAL_OBJECT_DIR.resolve():
        return candidate.read_bytes()
    return None
