import os
from pathlib import Path
from typing import Any

import torch
from PIL import Image
from ultralytics import YOLO

CATEGORIES = [
    "Bikes / Motorcycles",
    "Cars",
    "Phones",
    "Bags",
    "Others",
]

DEFAULT_CONFIDENCE_THRESHOLD = float(
    os.getenv("CLASSIFICATION_CONFIDENCE_THRESHOLD", "0.40")
)

WEIGHTS_DIR = Path(__file__).resolve().parent / "weights"

# COCO object detection mapping (explicitly excludes 'person' class 0)
COCO_CATEGORY_MAP = {
    1: "Bikes / Motorcycles",  # bicycle
    3: "Bikes / Motorcycles",  # motorcycle
    2: "Cars",                 # car
    67: "Phones",              # cell phone
    24: "Bags",                # backpack
    26: "Bags",                # handbag
    28: "Bags",                # suitcase
}

# ImageNet-1k classification fallback mapping (for close-ups / cropped objects)
IMAGENET_CATEGORY_MAP = {
    # Bikes / Motorcycles
    "mountain_bike": "Bikes / Motorcycles",
    "bicycle-built-for-two": "Bikes / Motorcycles",
    "moped": "Bikes / Motorcycles",
    "motor_scooter": "Bikes / Motorcycles",
    "unicycle": "Bikes / Motorcycles",
    "tricycle": "Bikes / Motorcycles",
    # Cars
    "sports_car": "Cars",
    "convertible": "Cars",
    "limousine": "Cars",
    "beach_wagon": "Cars",
    "minivan": "Cars",
    "cab": "Cars",
    "jeep": "Cars",
    "Model_T": "Cars",
    "racer": "Cars",
    "police_van": "Cars",
    "pickup": "Cars",
    # Phones
    "cellular_telephone": "Phones",
    "dial_telephone": "Phones",
    "pay-phone": "Phones",
    "iPod": "Phones",
    # Bags
    "backpack": "Bags",
    "mailbag": "Bags",
    "purse": "Bags",
    "plastic_bag": "Bags",
}


class ImageClassifier:
    """Lightweight local YOLO classifier targeting Bikes/Motorcycles, Cars, Phones, Bags, Others."""

    def __init__(self) -> None:
        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        WEIGHTS_DIR.mkdir(parents=True, exist_ok=True)
        det_path = WEIGHTS_DIR / "yolo11n.pt"
        cls_path = WEIGHTS_DIR / "yolo11n-cls.pt"

        # Load models once and reuse across requests.
        self.det_model = YOLO(str(det_path if det_path.exists() else "yolo11n.pt"))
        self.cls_model = YOLO(str(cls_path if cls_path.exists() else "yolo11n-cls.pt"))

    def classify(
        self,
        image: Image.Image,
        confidence_threshold: float | None = None,
    ) -> dict[str, Any]:
        threshold = (
            DEFAULT_CONFIDENCE_THRESHOLD
            if confidence_threshold is None
            else max(0.05, min(0.99, float(confidence_threshold)))
        )

        img_w, img_h = image.size
        img_area = max(1, img_w * img_h)

        # 1. Primary pass: YOLO11 detection (accurate for bicycle/motorcycle/car/cell phone/bags)
        det_results = self.det_model.predict(
            source=image,
            conf=0.20,
            device=self.device,
            verbose=False,
        )

        best_target: dict[str, Any] | None = None
        best_target_rank = -1.0
        best_non_target_conf = 0.0
        best_non_target_label = ""

        if det_results and det_results[0].boxes is not None:
            boxes = det_results[0].boxes
            names = det_results[0].names
            for box in boxes:
                cls_id = int(box.cls.item())
                conf = float(box.conf.item())
                label = str(names.get(cls_id, cls_id))

                # Strictly ignore person detections (no person/face recognition)
                if cls_id == 0 or label == "person":
                    continue

                if cls_id in COCO_CATEGORY_MAP:
                    x1, y1, x2, y2 = box.xyxy[0].tolist()
                    area_ratio = max(0.0, (x2 - x1) * (y2 - y1)) / img_area
                    rank_score = conf * (0.75 + 0.25 * min(area_ratio * 3.0, 1.0))
                    if rank_score > best_target_rank:
                        best_target_rank = rank_score
                        best_target = {
                            "category": COCO_CATEGORY_MAP[cls_id],
                            "confidence": conf,
                            "raw_label": label,
                            "model": "yolo11n",
                        }
                elif conf > best_non_target_conf:
                    best_non_target_conf = conf
                    best_non_target_label = label

        if best_target and best_target["confidence"] >= threshold:
            return {
                "category": best_target["category"],
                "confidence": round(best_target["confidence"], 4),
                "uncertain": False,
                "raw_label": best_target["raw_label"],
                "model": best_target["model"],
                "threshold": threshold,
            }

        # 2. Secondary pass: YOLO11-cls (helpful for tight close-ups)
        cls_results = self.cls_model.predict(
            source=image,
            device=self.device,
            verbose=False,
        )

        cls_scores: dict[str, float] = {}
        cls_top_labels: dict[str, str] = {}
        top1_label = ""
        top1_conf = 0.0

        if cls_results and cls_results[0].probs is not None:
            probs = cls_results[0].probs
            names = cls_results[0].names
            top5_indices = probs.top5
            top5_confs = probs.top5conf.tolist()

            if top5_indices:
                top1_label = str(names.get(int(top5_indices[0]), ""))
                top1_conf = float(top5_confs[0])

            for idx, conf in zip(top5_indices, top5_confs):
                label = str(names.get(int(idx), ""))
                mapped = IMAGENET_CATEGORY_MAP.get(label)
                if mapped:
                    cls_scores[mapped] = cls_scores.get(mapped, 0.0) + float(conf)
                    if mapped not in cls_top_labels:
                        cls_top_labels[mapped] = label

        if cls_scores:
            best_cls_cat = max(cls_scores, key=cls_scores.get)
            best_cls_conf = min(1.0, cls_scores[best_cls_cat])
            if best_cls_conf >= threshold:
                return {
                    "category": best_cls_cat,
                    "confidence": round(best_cls_conf, 4),
                    "uncertain": False,
                    "raw_label": cls_top_labels.get(best_cls_cat, top1_label),
                    "model": "yolo11n-cls",
                    "threshold": threshold,
                }
        else:
            best_cls_conf = 0.0

        # 3. Fallback to Others with uncertainty indicator
        candidate_conf = max(
            best_target["confidence"] if best_target else 0.0,
            best_cls_conf,
        )
        uncertain = bool(candidate_conf >= 0.18 or max(top1_conf, best_non_target_conf) < threshold)
        fallback_conf = (
            best_non_target_conf
            if best_non_target_conf >= top1_conf
            else top1_conf
        )
        raw_label = (
            best_target["raw_label"]
            if best_target and best_target["confidence"] >= 0.18
            else (best_non_target_label or top1_label or "unknown")
        )

        return {
            "category": "Others",
            "confidence": round(fallback_conf if not uncertain else max(candidate_conf, fallback_conf), 4),
            "uncertain": uncertain,
            "raw_label": raw_label,
            "model": "yolo11n+yolo11n-cls",
            "threshold": threshold,
        }
