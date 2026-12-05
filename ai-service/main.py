import io
import os

import clip
import torch
from fastapi import FastAPI, File, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field

app = FastAPI(title="RecallVision AI Service", version="1.0.0")

DEVICE = "cuda" if torch.cuda.is_available() else "cpu"
MODEL, PREPROCESS = clip.load("ViT-B/32", device=DEVICE)
MODEL.eval()


class TextRequest(BaseModel):
    query: str = Field(min_length=1, max_length=200)


@app.get("/")
def health():
    return {"service": "RecallVision AI", "status": "ready", "device": DEVICE}


@app.post("/embed-image")
async def embed_image(file: UploadFile = File(...)):
    allowed_types = {"image/jpeg", "image/png", "image/webp"}
    if file.content_type not in allowed_types:
        raise HTTPException(status_code=415, detail="Only JPG, PNG, and WEBP are supported")

    raw = await file.read()
    if not raw or len(raw) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Image must be between 1 byte and 5 MB")

    try:
        image = Image.open(io.BytesIO(raw)).convert("RGB")
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="Uploaded file is not a valid image")

    tensor = PREPROCESS(image).unsqueeze(0).to(DEVICE)

    with torch.inference_mode():
        features = MODEL.encode_image(tensor)
        features = features / features.norm(dim=-1, keepdim=True)

    return {"embedding": features[0].cpu().tolist()}


@app.post("/embed-text")
def embed_text(body: TextRequest):
    query = body.query.strip()
    if not query:
        raise HTTPException(status_code=400, detail="Search text cannot be empty")

    tokens = clip.tokenize([query]).to(DEVICE)

    with torch.inference_mode():
        features = MODEL.encode_text(tokens)
        features = features / features.norm(dim=-1, keepdim=True)

    return {"embedding": features[0].cpu().tolist()}
