import base64
import hashlib
import hmac
import os
import re

AADHAAR_PATTERN = re.compile(r"\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b")
PAN_PATTERN = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
PHONE_PATTERN = re.compile(r"(?:\+91[\s-]?)?[6-9]\d{9}\b")


def redact_pii_for_ai(text: str) -> str:
    masked = AADHAAR_PATTERN.sub("[REDACTED_AADHAAR]", text)
    masked = PAN_PATTERN.sub("[REDACTED_PAN]", masked)
    masked = PHONE_PATTERN.sub("[REDACTED_PHONE]", masked)
    return masked


def _derive_encryption_key(secret: str) -> bytes:
    return hashlib.sha256(f"flathunt-pii:{secret}".encode("utf-8")).digest()


def _keystream(key: bytes, nonce: bytes, length: int) -> bytes:
    blocks = []
    counter = 0
    while sum(len(b) for b in blocks) < length:
        blocks.append(hashlib.sha256(key + nonce + counter.to_bytes(4, "big")).digest())
        counter += 1
    return b"".join(blocks)[:length]


def encrypt_sensitive_text(plaintext: str, secret: str) -> str:
    key = _derive_encryption_key(secret)
    nonce = os.urandom(16)
    raw = plaintext.encode("utf-8")
    stream = _keystream(key, nonce, len(raw))
    ciphertext = bytes(a ^ b for a, b in zip(raw, stream))
    tag = hmac.new(key, nonce + ciphertext, hashlib.sha256).digest()
    return "enc:v1:" + base64.urlsafe_b64encode(nonce + tag + ciphertext).decode("ascii")


def decrypt_sensitive_text(stored: str, secret: str) -> str:
    if not stored.startswith("enc:v1:"):
        return stored
    blob = base64.urlsafe_b64decode(stored[7:].encode("ascii"))
    nonce, tag, ciphertext = blob[:16], blob[16:48], blob[48:]
    key = _derive_encryption_key(secret)
    expected_tag = hmac.new(key, nonce + ciphertext, hashlib.sha256).digest()
    if not hmac.compare_digest(tag, expected_tag):
        raise ValueError("Encrypted content integrity check failed.")
    stream = _keystream(key, nonce, len(ciphertext))
    plaintext = bytes(a ^ b for a, b in zip(ciphertext, stream))
    return plaintext.decode("utf-8")
