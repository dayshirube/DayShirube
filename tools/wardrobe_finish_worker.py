"""Dress a person in one or two garments with FASHN VTON 1.5. Runs in the private Python of wardrobe_finish_setup.py.

  wardrobe_finish_worker.py --check <home>
  wardrobe_finish_worker.py <home> <job.json> <progress.json> <out.jpg>

job.json: {"person": path, "garments": [{"category": "tops|bottoms|one-pieces", "image": path}], "seed": int}
"""
import colorsys
import json
import os
from pathlib import Path
import sys
import types

STEPS = 12          # 30 is the default of FASHN: no visible difference in our comparison, at more than twice the time
ASPECT = 2 / 3      # the model works on 576 x 864


def load_code(home: Path):
    """Import FASHN without two packages: its human parser (non-commercial terms) and matplotlib (one color function)."""
    import numpy as np
    labels = ["background", "face", "hair", "top", "dress", "skirt", "pants", "arms", "hands", "legs", "feet", "torso"]
    parser = types.ModuleType("fashn_human_parser")
    parser.LABELS_TO_IDS = {name: i for i, name in enumerate(labels)}
    parser.CATEGORY_TO_BODY_COVERAGE = {"tops": "upper", "bottoms": "lower", "one-pieces": "full"}
    parser.BODY_COVERAGE_TO_LABELS = {"upper": ["top"], "lower": ["pants"], "full": ["dress"]}
    parser.IDENTITY_LABELS = ["face", "hair"]

    class NoParser:
        def __init__(self, device=None):
            pass

        def predict(self, image):   # passed along by the pipeline, never read with the settings below
            return np.zeros(image.shape[:2], np.uint8)
    parser.FashnHumanParser = NoParser
    colors = types.ModuleType("matplotlib.colors")
    colors.hsv_to_rgb = lambda hsv: np.array(colorsys.hsv_to_rgb(*hsv))
    plot = types.ModuleType("matplotlib")
    plot.colors = colors
    sys.modules.update({"fashn_human_parser": parser, "matplotlib": plot, "matplotlib.colors": colors})
    sys.path.insert(0, str(home / "fashn" / "src"))
    import fashn_vton.tryon_mmdit as network
    from fashn_vton import TryOnPipeline
    rope = network.rope   # needs float64, which the GPU of a Mac does not have
    network.rope = lambda pos, dim, theta: rope(pos.cpu(), dim, theta).to(pos.device)
    return TryOnPipeline


def check(home: Path) -> None:
    import torch
    load_code(home)
    if not torch.backends.mps.is_available():
        raise SystemExit("no GPU")
    assert float(torch.ones(4, device="mps", dtype=torch.float16).sum()) == 4


def widen(image):
    """Room beside a narrow person photo: wide sleeves are cut off at its edge otherwise."""
    import cv2
    import numpy as np
    from PIL import Image
    missing = round(image.height * ASPECT) - image.width
    if missing <= 1:
        return image
    left = missing // 2
    return Image.fromarray(cv2.copyMakeBorder(np.array(image), 0, 0, left, missing - left, cv2.BORDER_REPLICATE))


def run(home: Path, job_path: Path, progress_path: Path, out: Path) -> None:
    def show(done=0, **more):
        tmp = progress_path.with_name(progress_path.name + ".new")
        tmp.write_text(json.dumps({"step": "run", "done": done, "total": total, "error": "", **more}), encoding="utf-8")
        tmp.replace(progress_path)

    job = json.loads(job_path.read_text(encoding="utf-8"))
    total = STEPS * len(job["garments"])
    show(step="load")
    import torch
    from PIL import Image, ImageOps
    pipeline = load_code(home)(weights_dir=str(home / "weights"), device="mps")
    model = pipeline.tryon_model
    pipeline.inference_dtype = torch.float16
    model.to(dtype=torch.float16)
    count = 0

    def forward(images, times, **inputs):
        """The guided and the unguided half one after the other: half the memory. The last step only uses the guided one."""
        nonlocal count
        count += 1
        inputs = {name: value for name, value in inputs.items() if value is not None}

        def half(guided):
            return model(images, times, mask=torch.tensor([guided], device=images.device), **inputs)["x"]
        guided = half(True)
        result = {"v_c": guided, "v_u": guided if count % STEPS == 0 else half(False)}
        torch.mps.synchronize()
        show(count)
        return result
    model.forward_for_cfg = forward

    def read(path):
        with Image.open(path) as image:
            return ImageOps.exif_transpose(image).convert("RGB")
    person = widen(read(job["person"]))
    for garment in job["garments"]:
        person = pipeline(person, read(garment["image"]), garment["category"], garment_photo_type="flat-lay",
                          segmentation_free=True, num_timesteps=STEPS, seed=job["seed"]).images[0]
    if max(person.convert("L").getextrema()) < 8:
        raise ValueError("empty picture")
    tmp = out.with_name(out.name + ".new")
    person.save(tmp, "JPEG", quality=93)
    tmp.replace(out)
    show(count, step="done")


def main(args):
    # CVE-2026-137940: block unused ImageMath and its native extension before any third-party imports.
    sys.modules["PIL.ImageMath"] = None
    sys.modules["PIL._imagingmath"] = None
    os.environ.setdefault("PYTORCH_MPS_HIGH_WATERMARK_RATIO", "1.0")   # fail instead of pushing the Mac into swap
    os.environ.setdefault("PYTORCH_MPS_LOW_WATERMARK_RATIO", "0.8")
    if args[0] == "--check":
        check(Path(args[1]))
    else:
        run(*(Path(p) for p in args[:4]))


if __name__ == "__main__":
    main(sys.argv[1:])
