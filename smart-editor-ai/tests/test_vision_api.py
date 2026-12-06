import base64
import io
import sys
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app as vision_app  # noqa: E402

client = TestClient(vision_app.app)


def _make_png_base64(width: int = 320, height: int = 180, color=(40, 120, 200)) -> str:
    img = Image.new("RGB", (width, height), color=color)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def test_health_endpoint():
    resp = client.get("/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert set(data["models_loaded"].keys()) == {
        "face_analyser",
        "face_swapper",
        "face_restorer",
    }


def test_resize_image_preserves_aspect_and_bounds():
    large = Image.new("RGB", (1920, 1080), color=(10, 20, 30))
    resized, scale = vision_app.resize_image(large, max_dim=960)
    assert resized.size == (960, 540)
    assert abs(scale - 0.5) < 1e-6

    small = Image.new("RGB", (640, 360), color=(10, 20, 30))
    unchanged, scale_small = vision_app.resize_image(small, max_dim=1024)
    assert unchanged.size == (640, 360)
    assert scale_small == 1.0


def test_color_transfer_preserves_dimensions():
    src = Image.new("RGB", (256, 256), color=(180, 90, 60))
    tgt = Image.new("RGB", (256, 256), color=(60, 140, 200))
    out = vision_app._color_transfer(src, tgt, strength=0.5)
    assert out.size == (256, 256)
    assert out.mode == "RGB"


def test_erase_text_endpoint_base64():
    b64 = _make_png_base64(320, 180, color=(20, 40, 80))
    resp = client.post(
        "/erase-text",
        json={
            "image_base64": b64,
            "bbox": [40, 40, 120, 40],
            "dilation_px": 4,
        },
    )
    assert resp.status_code == 200
    payload = resp.json()
    assert payload["width"] == 320
    assert payload["height"] == 180
    decoded = Image.open(io.BytesIO(base64.b64decode(payload["image_base64"])))
    assert decoded.size == (320, 180)


def test_detect_endpoint_schema(monkeypatch):
    sample_img = Image.new("RGB", (640, 360), color=(15, 25, 35))
    monkeypatch.setattr(vision_app, "download_image", lambda _url: sample_img)
    monkeypatch.setattr(
        vision_app,
        "build_layers",
        lambda _img, _scale: [
            {
                "id": "bg-1",
                "type": "background",
                "label": "Background",
                "bbox": [0, 0, 640, 360],
            }
        ],
    )

    resp = client.post(
        "/detect",
        json={"image_url": "https://example.com/thumb.png", "max_dim": 640},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert isinstance(data["layers"], list)
    assert len(data["layers"]) == 1
    assert data["layers"][0]["type"] == "background"
