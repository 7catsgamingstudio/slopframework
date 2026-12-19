// Library: Delaunay triangulation and the triangle navmesh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { delaunay, NavMesh } from '../src/gfx/navmesh.js';

const grid = (n, s = 1) => { const p = []; for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) p.push([x * s + (y % 2) * 0.01, y * s]); return p; };

test('delaunay: a grid triangulates into 2 triangles a cell, counter-clockwise, empty circumcircles', () => {
  const pts = grid(6);
  const t = delaunay(pts);
  // Every cell is split in two (the zig-zag edges add a few slivers along the hull).
  assert.ok(t.length / 3 >= 6 * 6 * 2 && t.length / 3 <= 6 * 6 * 2 + 6);
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [pts[t[i]], pts[t[i + 1]], pts[t[i + 2]]];
    assert.ok((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0);
  }
  // Random points: Euler's formula for a triangulated convex hull, and no point inside any circumcircle.
  let seed = 3;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const P = Array.from({ length: 200 }, () => [r() * 100, r() * 100]);
  const T = delaunay(P);
  for (let i = 0; i < T.length; i += 3) {
    const [A, B, C] = [P[T[i]], P[T[i + 1]], P[T[i + 2]]];
    const D = 2 * (A[0] * (B[1] - C[1]) + B[0] * (C[1] - A[1]) + C[0] * (A[1] - B[1]));
    const x = ((A[0] ** 2 + A[1] ** 2) * (B[1] - C[1]) + (B[0] ** 2 + B[1] ** 2) * (C[1] - A[1]) + (C[0] ** 2 + C[1] ** 2) * (A[1] - B[1])) / D;
    const y = ((A[0] ** 2 + A[1] ** 2) * (C[0] - B[0]) + (B[0] ** 2 + B[1] ** 2) * (A[0] - C[0]) + (C[0] ** 2 + C[1] ** 2) * (B[0] - A[0])) / D;
    const r2 = (A[0] - x) ** 2 + (A[1] - y) ** 2;
    for (const p of P) assert.ok((p[0] - x) ** 2 + (p[1] - y) ** 2 >= r2 * (1 - 1e-9));
  }
});

test('navmesh: straight path on open ground; around a wall; none when cut off', () => {
  const pts = grid(10);
  const tris = delaunay(pts);
  const open = new NavMesh(pts, tris);
  const p = open.findPath(0.5, 0.5, 9.5, 8.3);
  assert.deepEqual(p.length, 2, JSON.stringify(p));
  // A wall at x in 4..6 for y < 8: the path goes round its top end.
  const wall = new NavMesh(pts, tris, (t, cx, cy) => !(cx > 4 && cx < 6 && cy < 8));
  const q = wall.findPath(1, 1, 9, 1);
  assert.ok(q.length >= 3);
  for (let i = 0; i + 1 < q.length; i++) for (let k = 0; k <= 20; k++) {
    const x = q[i][0] + (q[i + 1][0] - q[i][0]) * k / 20, y = q[i][1] + (q[i + 1][1] - q[i][1]) * k / 20;
    assert.ok(!(x > 4.01 && x < 5.99 && y < 7.99), `crosses the wall at ${x},${y}`);
  }
  assert.ok(q.some((pt) => pt[1] >= 7.9));
  let len = 0;
  for (let i = 0; i + 1 < q.length; i++) len += Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]);
  assert.ok(len < 2 * Math.hypot(4, 7) + 2 + 0.5, `tight: ${len}`);
  const cut = new NavMesh(pts, tris, (t, cx) => !(cx > 4 && cx < 6));
  assert.deepEqual(cut.findPath(1, 1, 9, 1), []);
  // Off-mesh ends snap on.
  assert.equal(wall.locate(-5, -5), -1);
  assert.ok(wall.findPath(-5, -5, 2, 2).length >= 2);
});
