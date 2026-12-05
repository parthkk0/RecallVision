import io
import os
from typing import Optional

import torch
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field

from classifier import DEFAULT_CONFIDENCE_THRESHOLD, ImageClassifier
from dedup_service import DEFAULT_PHASH_THRESHOLD, PerceptualDedupService

app = FastAPI(title="RecallVision AI Service", version="2.0.0")

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
ALLOWED_TYPES = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024

# Load lightweight models once at startup and reuse across requests.
CLASSIFIER = ImageClassifier()
DEDUP_SERVICE = PerceptualDedupService()

# Optional lazy-loaded CLIP model to preserve existing /embed-image & /embed-text endpoints.
_CLIP_STATE = {"loaded": False, "model": None, "preprocess": None, "module": None}


def _get_clip():
    if not _CLIP_STATE["loaded"]:
        _CLIP_STATE["loaded"] = True
        try:
            import clip  # type: ignore

            model, preprocess = clip.load("ViT-B/32", device=DEVICE)
            model.eval()
            _CLIP_STATE["module"] = clip
            _CLIP_STATE["model"] = model
            _CLIP_STATE["preprocess"] = preprocess
        except Exception:
            _CLIP_STATE["module"] = None
            _CLIP_STATE["model"] = None
            _CLIP_STATE["preprocess"] = None

    if _CLIP_STATE["model"] is None:
        raise HTTPException(
            status_code=503,
            detail="CLIP embedding model is not available in this environment",
        )
    return _CLIP_STATE["module"], _CLIP_STATE["model"], _CLIP_STATE["preprocess"]


async def _read_and_validate_image(file: UploadFile) -> tuple[Image.Image, int, int, str]:
    if file.content_type and file.content_type.lower() not in ALLOWED_TYPES:
        raise HTTPException(status_code=415, detail="Only JPG, PNG, and WEBP are supported")

    raw = await file.read()
    if not raw or len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image must be between 1 byte and 5 MB")

    try:
        probe = Image.open(io.BytesIO(raw))
        probe.verify()
        image = Image.open(io.BytesIO(raw))
        image = ImageOps.exif_transpose(image)
        image_format = (image.format or "").upper()
        if image_format not in {"JPEG", "PNG", "WEBP"}:
            raise HTTPException(status_code=415, detail="Only JPG, PNG, and WEBP images are supported")
        rgb_image = image.convert("RGB")
        width, height = rgb_image.size
        if width <= 0 or height <= 0:
            raise ValueError("Invalid dimensions")
        return rgb_image, width, height, image_format
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(status_code=400, detail="Uploaded file is corrupted or not a valid image")


class TextRequest(BaseModel):
    query: str = Field(min_length=1, max_length=200)


class FindDuplicatesRequest(BaseModel):
    encoding_map: dict[str, str]
    max_distance_threshold: int = Field(default=DEFAULT_PHASH_THRESHOLD, ge=0, le=64)


@app.get("/")
def health():
    return {
        "service": "RecallVision AI",
        "status": "ready",
        "device": DEVICE,
        "classifier": "yolo11n + yolo11n-cls",
        "phash_engine": "imagededup.methods.PHash",
        "default_confidence_threshold": DEFAULT_CONFIDENCE_THRESHOLD,
        "default_phash_threshold": DEFAULT_PHASH_THRESHOLD,
    }


@app.post("/classify-image")
async def classify_image(
    file: UploadFile = File(...),
    confidence_threshold: Optional[float] = Query(default=None, ge=0.05, le=0.99),
):
    image, width, height, _ = await _read_and_validate_image(file)
    result = CLASSIFIER.classify(image, confidence_threshold=confidence_threshold)
    return {
        **result,
        "width": width,
        "height": height,
    }


@app.post("/phash/encode")
async def phash_encode(file: UploadFile = File(...)):
    image, width, height, fmt = await _read_and_validate_image(file)
    phash = DEDUP_SERVICE.encode_pil_image(image)
    return {
        "perceptual_hash": phash,
        "width": width,
        "height": height,
        "format": fmt,
    }


@app.post("/phash/find-duplicates")
def phash_find_duplicates(body: FindDuplicatesRequest):
    duplicates = DEDUP_SERVICE.find_duplicates(
        encoding_map=body.encoding_map,
        max_distance_threshold=body.max_distance_threshold,
    )
    return {
        "threshold": body.max_distance_threshold,
        "duplicates": duplicates,
    }


@app.post("/analyze-image")
async def analyze_image(
    file: UploadFile = File(...),
    confidence_threshold: Optional[float] = Query(default=None, ge=0.05, le=0.99),
):
    image, width, height, fmt = await _read_and_validate_image(file)
    classification = CLASSIFIER.classify(image, confidence_threshold=confidence_threshold)
    perceptual_hash = DEDUP_SERVICE.encode_pil_image(image)
    return {
        "classification": classification,
        "perceptual_hash": perceptual_hash,
        "width": width,
        "height": height,
        "format": fmt,
    }


@app.post("/embed-image")
async def embed_image(file: UploadFile = File(...)):
    clip_mod, model, preprocess = _get_clip()
    image, _, _, _ = await _read_and_validate_image(file)
    tensor = preprocess(image).unsqueeze(0).to(DEVICE)

    with torch.inference_mode():
        features = model.encode_image(tensor)
        features = features / features.norm(dim=-1, keepdim=True)

    return {"embedding": features[0].cpu().tolist()}


@app.post("/embed-text")
def embed_text(body: TextRequest):
    clip_mod, model, _ = _get_clip()
    query = body.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Search text cannot be empty")

    tokens = clip_mod.tokenize([query]).to(DEVICE)

    with torch.inference_mode():
        features = model.encode_text(tokens)
        features = features / features.norm(dim=-1, keepdim=True)

    return {"embedding": features[0].cpu().tolist()}
