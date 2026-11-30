"""Geometry of area shapes in map units: where a connection crosses the walls of its two areas.

A shape is a list of `{"rect": [x, y, w, h]}` and `{"poly": [[x, y], ...]}` parts (see `mapstate`).
"""
import math
from typing import Any

__all__ = ["gap", "in_shape", "toward"]

Point = tuple[float, float]
Segment = tuple[Point, Point]

_SAMPLES_PER_UNIT = 4


def _outlines(shape: list[dict[str, Any]]) -> list[list[Point]]:
    outlines = []
    for part in shape:
        if "rect" in part:
            x, y, w, h = part["rect"]
            outlines.append([(x, y), (x + w, y), (x + w, y + h), (x, y + h)])
        else:
            outlines.append([(float(px), float(py)) for px, py in part["poly"]])
    return outlines


def _segments(shape: list[dict[str, Any]]) -> list[Segment]:
    return [(o[i], o[(i + 1) % len(o)]) for o in _outlines(shape) for i in range(len(o))]


def _closest_on_segment(p: Point, seg: Segment) -> Point:
    (ax, ay), (bx, by) = seg
    dx, dy = bx - ax, by - ay
    length2 = dx * dx + dy * dy
    t = 0.0 if length2 == 0 else max(0.0, min(1.0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / length2))
    return ax + t * dx, ay + t * dy


def _closest(p: Point, segments: list[Segment]) -> tuple[Point, float]:
    best, best_d = p, math.inf
    for seg in segments:
        q = _closest_on_segment(p, seg)
        d = math.dist(p, q)
        if d < best_d:
            best, best_d = q, d
    return best, best_d


def in_shape(shape: list[dict[str, Any]], p: Point) -> bool:
    """True when `p` lies inside any part of `shape`, by the even-odd rule for each polygon."""
    for outline in _outlines(shape):
        inside = False
        for (xi, yi), (xj, yj) in zip(outline, outline[-1:] + outline[:-1]):
            if (yi > p[1]) != (yj > p[1]) and p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi:
                inside = not inside
        if inside:
            return True
    return False


def _boundary_samples(shape: list[dict[str, Any]], step: float) -> list[tuple[Point, Segment]]:
    samples = []
    for seg in _segments(shape):
        (ax, ay), (bx, by) = seg
        n = max(1, math.ceil(math.dist(seg[0], seg[1]) / step))
        samples += [((ax + (bx - ax) * i / n, ay + (by - ay) * i / n), seg) for i in range(n + 1)]
    return samples


def gap(shape_a: list[dict[str, Any]], shape_b: list[dict[str, Any]], unit: float) -> dict[str, Any]:
    """Where a connection between two areas crosses their walls, as `{"a": point, "b": point, "touching": bool}`.

    When the areas do not touch, `a` lies on the edge of area a and `b` on the edge of area b, at the middle
    of the narrowest band between them. When they touch, the two points lie half of `unit` on either side of
    the middle of the shared edge.
    """
    edge_b = _segments(shape_b)
    samples = [(p, seg, _closest(p, edge_b)[1]) for p, seg in _boundary_samples(shape_a, unit / _SAMPLES_PER_UNIT)]
    narrowest = min(d for _, _, d in samples)
    touching = narrowest <= unit * 0.01
    band = [(p, seg) for p, seg, d in samples if d <= narrowest + unit * 0.05]
    cx = sum(p[0] for p, _ in band) / len(band)
    cy = sum(p[1] for p, _ in band) / len(band)
    pa, seg = min(band, key=lambda s: math.dist(s[0], (cx, cy)))
    if not touching:
        pb, _ = _closest(pa, edge_b)
        return {"a": _rounded(pa), "b": _rounded(pb), "touching": False}
    (ax, ay), (bx, by) = seg
    length = math.dist(seg[0], seg[1]) or 1.0
    nx, ny = -(by - ay) / length, (bx - ax) / length
    if not in_shape(shape_b, (pa[0] + nx * unit / 4, pa[1] + ny * unit / 4)):
        nx, ny = -nx, -ny
    half = unit / 2
    return {
        "a": _rounded((pa[0] - nx * half, pa[1] - ny * half)),
        "b": _rounded((pa[0] + nx * half, pa[1] + ny * half)),
        "touching": True,
    }


def toward(start: list[float], end: list[float], limit: float) -> list[float]:
    """The point on the way from `start` to `end` at most `limit` away from `start`."""
    d = math.dist(start, end)
    if d <= limit:
        return list(end)
    return _rounded((start[0] + (end[0] - start[0]) * limit / d, start[1] + (end[1] - start[1]) * limit / d))


def _rounded(p: Point) -> list[float]:
    return [_number(p[0]), _number(p[1])]


def _number(v: float) -> float:
    r = round(v, 2)
    return int(r) if r == int(r) else r
