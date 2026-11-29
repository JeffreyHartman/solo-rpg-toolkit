"""PROTOTYPE. Draws a synthetic 4000 x 3000 dungeon image, 50 area masks and level-2.json.

Output goes to web/public/prototype-map/ (gitignored). The art is procedural, so no
published map content is involved. Map units are feet at 5 px per foot.
"""

import json
import random
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

PX = 5
W_FT, H_FT = 800, 600
COLS, ROWS = 10, 5
CELL_W, CELL_H = W_FT // COLS, H_FT // ROWS
CORRIDOR = 10
WALL_PX = 6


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


def rock_texture(rng: np.random.Generator, w: int, h: int) -> Image.Image:
    base = rng.normal(70, 6, (h // 8, w // 8)).clip(0, 255).astype(np.uint8)
    img = Image.fromarray(base, "L").resize((w, h), Image.BILINEAR).convert("RGB")
    draw = ImageDraw.Draw(img)
    for _ in range(9000):
        x, y = rng.integers(0, w), rng.integers(0, h)
        dx, dy = rng.integers(-14, 15), rng.integers(-14, 15)
        draw.line([(x, y), (x + dx, y + dy)], fill=(48, 44, 40), width=2)
    return img


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "masks").mkdir(exist_ok=True)
    rng = random.Random(48)
    nrng = np.random.default_rng(48)
    rooms, exits = build_layout(rng)
    w, h = W_FT * PX, H_FT * PX

    floor = Image.new("L", (w, h), 0)
    walls = Image.new("L", (w, h), 0)
    fd, wd = ImageDraw.Draw(floor), ImageDraw.Draw(walls)
    for room in rooms:
        for x, y, rw, rh in [room["rect"], *room["extra"]]:
            fd.rectangle([x * PX, y * PX, (x + rw) * PX - 1, (y + rh) * PX - 1], fill=255)
            wd.rectangle([x * PX - WALL_PX, y * PX - WALL_PX, (x + rw) * PX - 1 + WALL_PX, (y + rh) * PX - 1 + WALL_PX], fill=255)

    img = rock_texture(nrng, w, h)
    stone = nrng.normal(205, 9, (h, w)).clip(0, 255).astype(np.uint8)
    stone_rgb = np.stack([stone, (stone * 0.97).astype(np.uint8), (stone * 0.9).astype(np.uint8)], -1)
    floor_np = np.array(floor) > 0
    wall_np = np.array(walls) > 0
    arr = np.array(img)
    arr[wall_np] = (34, 30, 28)
    arr[floor_np] = stone_rgb[floor_np]
    grid = np.zeros((h, w), bool)
    grid[:, :: 10 * PX] = True
    grid[:: 10 * PX, :] = True
    arr[grid & floor_np] = (arr[grid & floor_np] * 0.8).astype(np.uint8)
    img = Image.fromarray(arr)
    draw = ImageDraw.Draw(img)
    font = ImageFont.load_default(size=44)
    for room in rooms:
        x, y, rw, rh = room["rect"]
        draw.text((x * PX + 14, y * PX + 10), str(int(room["id"][1:]) + 1), fill=(120, 30, 24), font=font)
    sx, sy, sw, sh = rooms[0]["rect"]
    for i in range(6):
        yy = (sy + sh - 25) * PX + i * 18
        draw.line([((sx + 8) * PX, yy), ((sx + 28) * PX, yy)], fill=(40, 36, 34), width=5)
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
