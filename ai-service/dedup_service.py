import os
from typing import Any

import numpy as np
from imagededup.methods import PHash
from PIL import Image

DEFAULT_PHASH_THRESHOLD = int(os.getenv("PHASH_MAX_DISTANCE", "8"))


class PerceptualDedupService:
    """Near-duplicate image detection powered by idealo/imagededup PHash."""

    def __init__(self) -> None:
        self.phasher = PHash(verbose=False)

    def encode_pil_image(self, image: Image.Image) -> str:
        rgb_image = image.convert("RGB")
        image_array = np.asarray(rgb_image)
        phash = self.phasher.encode_image(image_array=image_array)
        if not phash:
            raise ValueError("Failed to compute perceptual hash")
        return str(phash)

    def encode_directory(self, image_dir: str) -> dict[str, str]:
        return self.phasher.encode_images(
            image_dir=image_dir,
            num_enc_workers=0,
        )

    def hamming_distance(self, hash1: str, hash2: str) -> int:
        return int(self.phasher.hamming_distance(hash1, hash2))

    def find_duplicates(
        self,
        encoding_map: dict[str, str],
        max_distance_threshold: int | None = None,
    ) -> dict[str, list[dict[str, Any]]]:
        threshold = (
            DEFAULT_PHASH_THRESHOLD
            if max_distance_threshold is None
            else max(0, min(64, int(max_distance_threshold)))
        )

        clean_map = {
            str(photo_id): str(phash).strip()
            for photo_id, phash in encoding_map.items()
            if photo_id and phash and len(str(phash).strip()) == 16
        }

        if len(clean_map) < 2:
            return {photo_id: [] for photo_id in clean_map}

        raw_matches = self.phasher.find_duplicates(
            encoding_map=clean_map,
            max_distance_threshold=threshold,
            scores=True,
            num_dist_workers=0,
        )

        formatted: dict[str, list[dict[str, Any]]] = {}
        for photo_id, matches in raw_matches.items():
            formatted[photo_id] = [
                {
                    "id": str(match_id),
                    "distance": int(distance),
                    "similarity": round(max(0.0, 1.0 - (int(distance) / 64.0)) * 100.0, 2),
                }
                for match_id, distance in matches
                if str(match_id) != str(photo_id)
            ]

        return formatted
