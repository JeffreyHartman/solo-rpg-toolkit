"""PROTOTYPE. Draws a synthetic 4000 x 3000 dungeon image, 50 area masks and level-2.json.

Output goes to web/public/prototype-map/ (gitignored). The art is procedural, so no
published map content is involved. Map units are feet at 5 px per foot.
"""

import json
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

PX = 5
W_FT, H_FT = 800, 600
COLS, ROWS = 10, 5
CELL_W, CELL_H = W_FT // COLS, H_FT // ROWS
CORRIDOR = 10
WALL_PX = 10


def snap(v: float) -> int:
    return int(round(v / 5) * 5)


def build_layout(rng: random.Random):
    rooms = []
    for r in range(ROWS):
        for c in range(COLS):
            cx, cy = c * CELL_W + CELL_W // 2, r * CELL_H + CELL_H // 2
            w = snap(rng.uniform(30, CELL_W - 20))
            h = snap(rng.uniform(30, CELL_H - 30))
            x = snap(cx - w / 2 + rng.uniform(-(w / 2 - 10), w / 2 - 10) * 0.4)
            y = snap(cy - h / 2 + rng.uniform(-(h / 2 - 10), h / 2 - 10) * 0.4)
            rooms.append({"id": f"a{r * COLS + c:02d}", "rect": [x, y, w, h], "cx": cx, "cy": cy, "extra": []})

    exits = []

    def corridor(a, b, horizontal):
        ra, rb = a["rect"], b["rect"]
        if horizontal:
            y = a["cy"] - CORRIDOR // 2
            x0, x1 = ra[0] + ra[2], rb[0]
            mid = snap((x0 + x1) / 2)
            a["extra"].append([x0, y, mid - x0, CORRIDOR])
            b["extra"].append([mid, y, x1 - mid, CORRIDOR])
            exits.append({"id": f"{a['id']}-{b['id']}", "a": a["id"], "b": b["id"], "at": [mid, a["cy"]], "dir": "v"})
        else:
            x = a["cx"] - CORRIDOR // 2
            y0, y1 = ra[1] + ra[3], rb[1]
            mid = snap((y0 + y1) / 2)
            a["extra"].append([x, y0, CORRIDOR, mid - y0])
            b["extra"].append([x, mid, CORRIDOR, y1 - mid])
            exits.append({"id": f"{a['id']}-{b['id']}", "a": a["id"], "b": b["id"], "at": [a["cx"], mid], "dir": "h"})

    for r in range(ROWS):
        for c in range(COLS):
            i = r * COLS + c
            if c < COLS - 1 and (r % 2 == 0 or rng.random() < 0.6):
                corridor(rooms[i], rooms[i + 1], True)
            if r < ROWS - 1 and (c % 3 == 0 or rng.random() < 0.35):
                corridor(rooms[i], rooms[i + COLS], False)
    return rooms, exits


def low_noise(rng: np.random.Generator, w: int, h: int, cell: int, amp: float) -> np.ndarray:
    small = rng.normal(0, amp, (h // cell + 2, w // cell + 2)).astype(np.float32)
    return np.array(Image.fromarray(small, "F").resize((w + 2 * cell, h + 2 * cell), Image.BICUBIC))[:h, :w]


def paint(rng: np.random.Generator, rooms, floor: Image.Image, w: int, h: int) -> Image.Image:
    """Draws a coloured cave-and-stone style so the image reads as art, not as the app's own render."""
    soft = np.array(floor.filter(ImageFilter.GaussianBlur(5)), np.float32)
    rough = (soft + low_noise(rng, w, h, 24, 55)) > 128
    rough_img = Image.fromarray((rough * 255).astype(np.uint8))
    wall = np.array(rough_img.filter(ImageFilter.GaussianBlur(3))) > 25

    rock = np.stack([np.full((h, w), 52), np.full((h, w), 66), np.full((h, w), 58)], -1).astype(np.float32)
    rock += low_noise(rng, w, h, 40, 10)[..., None]
    sand = np.stack([np.full((h, w), 214), np.full((h, w), 190), np.full((h, w), 146)], -1).astype(np.float32)
    sand += (low_noise(rng, w, h, 16, 12) + rng.normal(0, 6, (h, w)).astype(np.float32))[..., None]
    arr = rock
    arr[wall] = (58, 34, 20)
    arr[rough] = sand[rough]
    img = Image.fromarray(arr.clip(0, 255).astype(np.uint8))
    draw = ImageDraw.Draw(img)

    rr = random.Random(7)
    for _ in range(14000):
        x, y = int(rr.uniform(0, w)), int(rr.uniform(0, h))
        if not wall[y, x]:
            draw.point((x, y), fill=(34, 44, 38))
    for i, room in enumerate(rooms):
        x, y, rw, rh = (v * PX for v in room["rect"])
        if i % 6 == 3:
            cx, cy, a, b = x + rw * 0.55, y + rh * 0.6, rw * 0.3, rh * 0.25
            draw.ellipse([cx - a, cy - b, cx + a, cy + b], fill=(54, 116, 158))
            draw.ellipse([cx - a * 0.6, cy - b * 0.5, cx + a * 0.3, cy + b * 0.2], fill=(88, 150, 186))
        if i % 5 == 1:
            for _ in range(40):
                mx, my = rr.uniform(x + 10, x + rw - 10), rr.uniform(y + 10, y + rh - 10)
                r = rr.uniform(4, 14)
                draw.ellipse([mx - r, my - r, mx + r, my + r], fill=(96, 128, 62))
        if i % 7 == 2:
            for _ in range(25):
                mx, my = rr.uniform(x + 8, x + rw - 8), rr.uniform(y + 8, y + rh - 8)
                r = rr.uniform(3, 9)
                draw.ellipse([mx - r, my - r, mx + r, my + r], fill=(120, 108, 92), outline=(70, 56, 44))
    font = ImageFont.load_default(size=40)
    for room in rooms:
        x, y, _, _ = room["rect"]
        cx, cy = x * PX + 38, y * PX + 38
        draw.ellipse([cx - 26, cy - 26, cx + 26, cy + 26], fill=(246, 236, 210), outline=(140, 30, 24), width=4)
        draw.text((cx, cy), str(int(room["id"][1:]) + 1), fill=(140, 30, 24), font=font, anchor="mm")
    sx, sy, sw, sh = rooms[0]["rect"]
    for i in range(6):
        yy = (sy + sh - 25) * PX + i * 18
        draw.line([((sx + 8) * PX, yy), ((sx + 28) * PX, yy)], fill=(58, 34, 20), width=6)
    return img


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "masks").mkdir(exist_ok=True)
    rng = random.Random(48)
    nrng = np.random.default_rng(48)
    rooms, exits = build_layout(rng)
    w, h = W_FT * PX, H_FT * PX

    floor = Image.new("L", (w, h), 0)
    fd = ImageDraw.Draw(floor)
    for room in rooms:
        for x, y, rw, rh in [room["rect"], *room["extra"]]:
            fd.rectangle([x * PX, y * PX, (x + rw) * PX - 1, (y + rh) * PX - 1], fill=255)

    img = paint(nrng, rooms, floor, w, h)
    img.save(out / "level-2.png", optimize=True)

    areas = {}
    for room in rooms:
        boxes = [[x * PX - WALL_PX, y * PX - WALL_PX, (x + rw) * PX + WALL_PX, (y + rh) * PX + WALL_PX] for x, y, rw, rh in [room["rect"], *room["extra"]]]
        bbox = (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))
        crop = Image.new("L", (bbox[2] - bbox[0], bbox[3] - bbox[1]), 0)
        cd = ImageDraw.Draw(crop)
        for b in boxes:
            cd.rectangle([b[0] - bbox[0], b[1] - bbox[1], b[2] - bbox[0] - 1, b[3] - bbox[1] - 1], fill=255)
        rgba = Image.new("RGBA", crop.size, (0, 0, 0, 0))
        rgba.putalpha(crop)
        name = f"masks/{room['id']}.png"
        rgba.save(out / name, optimize=True)
        areas[room["id"]] = {
            "id": room["id"],
            "name": f"Room {int(room['id'][1:]) + 1}",
            "shape": [{"rect": r} for r in [room["rect"], *room["extra"]]],
            "mask": {"src": f"/prototype-map/{name}", "rect": [b / PX for b in (bbox[0], bbox[1], bbox[2] - bbox[0], bbox[3] - bbox[1])]},
        }
    (out / "level-2.json").write_text(json.dumps({"size": [W_FT, H_FT], "areas": areas, "exits": exits}, indent=2))
    print(f"wrote {len(areas)} areas, {len(exits)} exits to {out}")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parents[3] / "public" / "prototype-map")
