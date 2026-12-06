"""Plane geometry of map shapes in map units: boxes, whether two areas touch, gaps, and the layout of areas with no shape.

A shape is a list of `{"rect": [x, y, w, h]}` and `{"poly": [[x, y], ...]}` parts (ADR 0006).
"""
import math
from collections.abc import Sequence
from typing import Any

__all__ = [
    "Box", "LayoutError", "box", "gap", "in_shape", "inner_point", "lay_out", "point_segment_distance", "touches",
    "toward",
]

Box = tuple[float, float, float, float]
"""`(x0, y0, x1, y1)`: the left, top, right and bottom edges."""
Point = tuple[float, float]

LAYOUT_ROUNDS = 500
SEPARATION_ROUNDS = 400


class LayoutError(ValueError):
    """The areas with no shape do not fit in the map bounds. `args[0]` names them."""


def _polygons(shape: Sequence[dict[str, Any]]) -> list[list[Point]]:
    out = []
    for part in shape:
        if "rect" in part:
            x, y, w, h = part["rect"]
            out.append([(x, y), (x + w, y), (x + w, y + h), (x, y + h)])
        else:
            out.append([(float(px), float(py)) for px, py in part["poly"]])
    return out


def box(shape: Sequence[dict[str, Any]]) -> Box:
    """The box around every point of a shape that has at least one part."""
    points = [p for polygon in _polygons(shape) for p in polygon]
    xs, ys = [p[0] for p in points], [p[1] for p in points]
    return min(xs), min(ys), max(xs), max(ys)


def _segment_distance(a: Point, b: Point, c: Point, d: Point) -> float:
    if _segments_cross(a, b, c, d):
        return 0.0
    return min(
        point_segment_distance(a, c, d),
        point_segment_distance(b, c, d),
        point_segment_distance(c, a, b),
        point_segment_distance(d, a, b),
    )


def point_segment_distance(p: Sequence[float], a: Sequence[float], b: Sequence[float]) -> float:
    """The distance from `p` to the nearest point of the segment from `a` to `b`."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = dx * dx + dy * dy
    t = 0.0 if length == 0 else max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    return math.dist(p, (a[0] + t * dx, a[1] + t * dy))


def _segments_cross(a: Point, b: Point, c: Point, d: Point) -> bool:
    def side(p: Point, q: Point, r: Point) -> float:
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    return side(a, b, c) * side(a, b, d) < 0 and side(c, d, a) * side(c, d, b) < 0


def _inside(p: Point, polygon: list[Point]) -> bool:
    inside = False
    for (ax, ay), (bx, by) in zip(polygon, polygon[1:] + polygon[:1], strict=True):
        if (ay > p[1]) != (by > p[1]) and p[0] < ax + (p[1] - ay) * (bx - ax) / (by - ay):
            inside = not inside
    return inside


def touches(one: Sequence[dict[str, Any]], other: Sequence[dict[str, Any]], tolerance: float) -> bool:
    """True when the edges of two shapes come within `tolerance` of each other, or one shape overlaps the other."""
    for p in _polygons(one):
        for q in _polygons(other):
            if _inside(p[0], q) or _inside(q[0], p):
                return True
            for a, b in zip(p, p[1:] + p[:1], strict=True):
                for c, d in zip(q, q[1:] + q[:1], strict=True):
                    if _segment_distance(a, b, c, d) <= tolerance:
                        return True
    return False


def lay_out(
    size: tuple[float, float],
    fixed: dict[str, Sequence[dict[str, Any]]],
    free: Sequence[str],
    connections: Sequence[tuple[str, str]],
) -> dict[str, list[dict[str, Any]]]:
    """Give each id in `free` a square shape, with a spring layout along `connections`.

    A square is a sixteenth of the short side of the map, smaller when many squares must share the room.

    `fixed` holds the areas that already have a shape. Connections pull their two areas to a set
    distance, every pair of areas pushes apart, and a last pass moves the squares until no square
    overlaps another box or leaves the bounds. A weak pull to the centre keeps them off the edges. Raises `LayoutError` when that pass cannot finish.
    """
    width, height = size
    boxes = {area_id: box(shape) for area_id, shape in fixed.items()}
    room = max(width * height - sum((b[2] - b[0]) * (b[3] - b[1]) for b in boxes.values()), 0.0)
    half = min(min(width, height) / 16, math.sqrt(room / max(len(free), 1)) / 4)
    ideal = half * 4
    gap = half / 2
    pos: dict[str, list[float]] = {area_id: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] for area_id, b in boxes.items()}
    for i, area_id in enumerate(free):
        angle = 2 * math.pi * i / len(free)
        pos[area_id] = [width / 2 + math.cos(angle) * width * 0.35, height / 2 + math.sin(angle) * height * 0.35]
    links = [(a, b) for a, b in connections if a in pos and b in pos and a != b]

    def clamp(p: list[float]) -> None:
        p[0] = min(width - half, max(half, p[0]))
        p[1] = min(height - half, max(half, p[1]))

    reach = {area_id: max(b[2] - b[0], b[3] - b[1]) / 2 for area_id, b in boxes.items()}
    centre = (width / 2, height / 2)
    for round_ in range(LAYOUT_ROUNDS):
        heat = min(width, height) / 10 * (1 - round_ / LAYOUT_ROUNDS) + 0.01
        force = {area_id: [0.0, 0.0] for area_id in free}
        for n, area_id in enumerate(free):
            here = pos[area_id]
            for other, there in pos.items():
                if other == area_id:
                    continue
                dx, dy, d = _direction(here, there, n)
                d = max(d - reach.get(other, 0.0), 0.01)
                if d < 3 * ideal:
                    force[area_id][0] += dx * ideal * ideal / d
                    force[area_id][1] += dy * ideal * ideal / d
            force[area_id][0] += (centre[0] - here[0]) * 0.05
            force[area_id][1] += (centre[1] - here[1]) * 0.05
        for a, b in links:
            dx, dy, d = _direction(pos[b], pos[a], 0)
            pull = d * d / ideal
            if a in force:
                force[a][0] += dx * pull
                force[a][1] += dy * pull
            if b in force:
                force[b][0] -= dx * pull
                force[b][1] -= dy * pull
        for area_id in free:
            fx, fy = force[area_id]
            scale = min(1.0, heat / max(math.hypot(fx, fy), 1e-9))
            pos[area_id][0] += fx * scale
            pos[area_id][1] += fy * scale
            clamp(pos[area_id])

    square = lambda area_id: (pos[area_id][0] - half, pos[area_id][1] - half, pos[area_id][0] + half, pos[area_id][1] + half)
    for _ in range(SEPARATION_ROUNDS):
        clashes = 0
        for i, area_id in enumerate(free):
            for other in [*boxes, *free[:i]]:
                mine = square(area_id)
                theirs = boxes[other] if other in boxes else square(other)
                shift = _separation(mine, theirs, gap)
                if shift is None:
                    continue
                clashes += 1
                share = 0.5 if other in pos and other not in boxes else 1.0
                pos[area_id][0] += shift[0] * share
                pos[area_id][1] += shift[1] * share
                clamp(pos[area_id])
                if share < 1:
                    pos[other][0] -= shift[0] * share
                    pos[other][1] -= shift[1] * share
                    clamp(pos[other])
        if not clashes:
            return {area_id: [{"rect": [round(pos[area_id][0] - half, 2), round(pos[area_id][1] - half, 2),
                                         round(2 * half, 2), round(2 * half, 2)]}] for area_id in free}
    crowded = ", ".join(repr(a) for a in free)
    raise LayoutError(f"no room to lay out {crowded} in the map bounds {width} x {height}")


def _direction(here: list[float], there: list[float], salt: int) -> tuple[float, float, float]:
    """The unit vector from `there` to `here`, and their distance. Two equal points get a fixed direction from `salt`."""
    dx, dy = here[0] - there[0], here[1] - there[1]
    d = math.hypot(dx, dy)
    if d < 1e-6:
        angle = salt + 1.0
        return math.cos(angle), math.sin(angle), 0.01
    return dx / d, dy / d, max(d, 0.01)


def _separation(mine: Box, theirs: Box, gap: float) -> tuple[float, float] | None:
    """The smallest shift of `mine` that leaves `gap` between the boxes, or None when they are already apart."""
    left = theirs[0] - gap - mine[2]
    right = theirs[2] + gap - mine[0]
    up = theirs[1] - gap - mine[3]
    down = theirs[3] + gap - mine[1]
    slack = gap * 0.01
    if left >= -slack or right <= slack or up >= -slack or down <= slack:
        return None
    x = left - slack if -left < right else right + slack
    y = up - slack if -up < down else down + slack
    return (x, 0.0) if abs(x) < abs(y) else (0.0, y)


_GAP_SAMPLES_PER_UNIT = 4


def in_shape(shape: Sequence[dict[str, Any]], p: Point) -> bool:
    """True when `p` lies inside any part of `shape`."""
    return any(_inside(p, polygon) for polygon in _polygons(shape))


def inner_point(shape: Sequence[dict[str, Any]], grid: float) -> list[float]:
    """A point inside `shape`: the middle of its box when that lies inside, else the point inside the shape nearest to
    that middle on a lattice of half `grid` steps.

    The box middle of an L or T shaped hall lies in the rock of its inner corner. Half steps, not grid space centres,
    because a FlexTale hall one grid space wide runs along grid lines, so no grid space centre lies inside it. A shape
    that holds no lattice point gets the box middle.
    """
    x0, y0, x1, y1 = box(shape)
    middle = ((x0 + x1) / 2, (y0 + y1) / 2)
    if in_shape(shape, middle):
        return _rounded(middle)
    half = grid / 2
    lattice = [
        (i * half, j * half)
        for i in range(math.floor(x0 / half), math.ceil(x1 / half) + 1)
        for j in range(math.floor(y0 / half), math.ceil(y1 / half) + 1)
    ]
    inside = [p for p in lattice if _clear_inside(shape, p)]
    return _rounded(min(inside, key=lambda p: math.dist(p, middle)) if inside else middle)


def _clear_inside(shape: Sequence[dict[str, Any]], p: Point) -> bool:
    """True when `p` lies inside `shape` and on none of its edges."""
    return in_shape(shape, p) and all(point_segment_distance(p, a, b) > 1e-9 for a, b in _edges(shape))


def _edges(shape: Sequence[dict[str, Any]]) -> list[tuple[Point, Point]]:
    return [(a, b) for polygon in _polygons(shape) for a, b in zip(polygon, polygon[1:] + polygon[:1], strict=True)]


def _closest_on(p: Point, a: Point, b: Point) -> Point:
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = dx * dx + dy * dy
    t = 0.0 if length == 0 else max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    return a[0] + t * dx, a[1] + t * dy


def gap(shape_a: Sequence[dict[str, Any]], shape_b: Sequence[dict[str, Any]], unit: float) -> dict[str, Any]:
    """Where a connection between two areas crosses their walls, as `{"a": point, "b": point, "touching": bool}`.

    When the areas do not touch, `a` lies on the edge of area a and `b` on the edge of area b, at the middle
    of the narrowest band between them. When they touch, the two points lie half of `unit` on either side of
    the middle of the shared edge.
    """
    edges_b = _edges(shape_b)
    step = unit / _GAP_SAMPLES_PER_UNIT
    samples = []
    for a, b in _edges(shape_a):
        n = max(1, math.ceil(math.dist(a, b) / step))
        for i in range(n + 1):
            p = (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)
            samples.append((p, (a, b), min(point_segment_distance(p, c, d) for c, d in edges_b)))
    narrowest = min(d for _, _, d in samples)
    band = [(p, edge) for p, edge, d in samples if d <= narrowest + unit * 0.05]
    middle = (sum(p[0] for p, _ in band) / len(band), sum(p[1] for p, _ in band) / len(band))
    pa, (ea, eb) = min(band, key=lambda s: math.dist(s[0], middle))
    if narrowest > unit * 0.01:
        pb = min((_closest_on(pa, c, d) for c, d in edges_b), key=lambda q: math.dist(pa, q))
        return {"a": _rounded(pa), "b": _rounded(pb), "touching": False}
    length = math.dist(ea, eb) or 1.0
    nx, ny = -(eb[1] - ea[1]) / length, (eb[0] - ea[0]) / length
    if not in_shape(shape_b, (pa[0] + nx * unit / 4, pa[1] + ny * unit / 4)):
        nx, ny = -nx, -ny
    half = unit / 2
    return {
        "a": _rounded((pa[0] - nx * half, pa[1] - ny * half)),
        "b": _rounded((pa[0] + nx * half, pa[1] + ny * half)),
        "touching": True,
    }


def toward(start: Sequence[float], end: Sequence[float], limit: float) -> list[float]:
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
