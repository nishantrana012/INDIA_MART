import base64
import os
from pathlib import Path
from typing import Dict, List, Optional, Tuple
import fitz

MAX_PDF_PAGES = 50


def _ocr_image_bytes(image_bytes: bytes, media_type: str = "image/png") -> str:
    vision_creds = os.getenv("GOOGLE_CLOUD_VISION_CREDENTIALS", "").strip()
    vision_key = (
        os.getenv("GOOGLE_CLOUD_VISION_API_KEY", "").strip()
        or os.getenv("GOOGLE_MAPS_SERVER_KEY", "").strip()
        or os.getenv("GOOGLE_MAPS_API_KEY", "").strip()
    )
    if vision_key or vision_creds:
        try:
            import httpx

            api_key = vision_key
            if api_key:
                resp = httpx.post(
                    f"https://vision.googleapis.com/v1/images:annotate?key={api_key}",
                    json={
                        "requests": [
                            {
                                "image": {"content": base64.b64encode(image_bytes).decode("ascii")},
                                "features": [{"type": "DOCUMENT_TEXT_DETECTION"}],
                                "imageContext": {"languageHints": ["en", "hi", "kn"]},
                            }
                        ]
                    },
                    timeout=15.0,
                )
                if resp.status_code == 200:
                    responses = resp.json().get("responses", [])
                    if responses:
                        text = responses[0].get("fullTextAnnotation", {}).get("text", "").strip()
                        if text:
                            return text
        except Exception:
            pass

    anthropic_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
    if anthropic_key:
        try:
            import anthropic

            client = anthropic.Anthropic(api_key=anthropic_key)
            model = os.getenv("ANTHROPIC_MODEL", "claude-sonnet-4-20250514").strip()
            msg = client.messages.create(
                model=model,
                max_tokens=2000,
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "image",
                                "source": {
                                    "type": "base64",
                                    "media_type": media_type,
                                    "data": base64.b64encode(image_bytes).decode("ascii"),
                                },
                            },
                            {
                                "type": "text",
                                "text": "Transcribe all readable text in this rental agreement page accurately (English, Hindi, or Kannada). Output text only.",
                            },
                        ],
                    }
                ],
            )
            return "".join(b.text for b in msg.content if getattr(b, "type", "") == "text").strip()
        except Exception:
            pass

    return ""


def extract_pdf_pages(
    file_bytes: Optional[bytes] = None,
    file_path: Optional[str] = None,
) -> Tuple[List[Dict[str, object]], bool]:
    if file_bytes is not None:
        doc = fitz.open(stream=file_bytes, filetype="pdf")
    elif file_path is not None:
        doc = fitz.open(file_path)
    else:
        raise ValueError("Either file_bytes or file_path must be provided.")

    pages: List[Dict[str, object]] = []
    ocr_used = False
    try:
        if len(doc) > MAX_PDF_PAGES:
            raise ValueError(f"PDF exceeds maximum allowed page limit of {MAX_PDF_PAGES} pages.")
        for idx, page in enumerate(doc, start=1):
            text = page.get_text("text").strip()
            if not text:
                pix = page.get_pixmap(dpi=150)
                ocr_text = _ocr_image_bytes(pix.tobytes("png"), media_type="image/png")
                if ocr_text:
                    text = ocr_text
                    ocr_used = True
            pages.append({"page": idx, "text": text})
    finally:
        doc.close()

    return pages, ocr_used


def extract_pdf_text(file_bytes: Optional[bytes] = None, file_path: Optional[str] = None) -> str:
    pages, _ = extract_pdf_pages(file_bytes=file_bytes, file_path=file_path)
    return "\n\n".join(
        f"[Page {p['page']}]\n{p['text']}" for p in pages if str(p["text"]).strip()
    ).strip()


def extract_image_agreement_text(image_bytes: bytes, media_type: str) -> str:
    return _ocr_image_bytes(image_bytes, media_type=media_type)


def generate_sample_agreement_pdf(output_path: Path, agreement_text: str) -> str:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if not output_path.exists():
        doc = fitz.open()
        page = doc.new_page(width=595, height=842)
        rect = fitz.Rect(50, 50, 545, 792)
        page.insert_textbox(rect, agreement_text, fontsize=10.5, fontname="helv", lineheight=1.35)
        doc.save(str(output_path))
        doc.close()
    return str(output_path)
