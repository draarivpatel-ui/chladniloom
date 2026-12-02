// Watertightness analysis for triangle soups: directed half-edge pairing,
// open/non-manifold edge counts, degenerate triangles, signed volume.
// Used by the test suite and by the app's fabrication telemetry.

// triangles: Array of 9 numbers [x0,y0,z0, x1,y1,z1, x2,y2,z2] or
// Array of 3 vertices [[x,y,z],[x,y,z],[x,y,z]]. Returns statistics.
export function analyzeMesh(triangles) {
  const tris = triangles.map((t) => (Array.isArray(t[0]) ? t.flat() : t));
  const edgeCount = new Map(); // "minIdx,maxIdx" -> count
  const dirEdgeCount = new Map(); // "aIdx->bIdx" -> count
  const vid = new Map(); // "x,y,z" quantized -> index
  const idxOf = (x, y, z) => {
    const k = `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
    let id = vid.get(k);
    if (id === undefined) { id = vid.size; vid.set(k, id); }
    return id;
  };

  let degenerate = 0;
  let signedVolume6 = 0;
  const EPS_AREA2 = 1e-14;

  for (const t of tris) {
    const ax = t[0], ay = t[1], az = t[2];
    const bx = t[3], by = t[4], bz = t[5];
    const cx = t[6], cy = t[7], cz = t[8];
    // Degenerate check via squared area of the cross product.
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const wx = cx - ax, wy = cy - ay, wz = cz - az;
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    if (nx * nx + ny * ny + nz * nz < EPS_AREA2) degenerate++;
    // Signed volume contribution: V = sum dot(a, cross(b, c)) / 6
    signedVolume6 += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);

    const ids = [idxOf(ax, ay, az), idxOf(bx, by, bz), idxOf(cx, cy, cz)];
    for (let e = 0; e < 3; e++) {
      const a = ids[e], b = ids[(e + 1) % 3];
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const uk = `${lo},${hi}`;
      edgeCount.set(uk, (edgeCount.get(uk) || 0) + 1);
      const dk = `${a},${b}`;
      dirEdgeCount.set(dk, (dirEdgeCount.get(dk) || 0) + 1);
    }
  }

  let openEdges = 0;         // undirected edge used exactly once
  let nonManifoldEdges = 0;  // undirected edge used 3+ times
  let unpairedDirected = 0;  // directed half-edge lacking its opposite twin
  for (const [k, c] of edgeCount) {
    if (c === 1) openEdges++;
    else if (c > 2) nonManifoldEdges++;
  }
  for (const [k, c] of dirEdgeCount) {
    const [a, b] = k.split(',');
    const rev = dirEdgeCount.get(`${b},${a}`) || 0;
    if (rev !== c) unpairedDirected++;
  }

  return {
    triangles: tris.length,
    vertices: vid.size,
    openEdges,
    nonManifoldEdges,
    unpairedDirected,
    degenerate,
    signedVolume: signedVolume6 / 6,
    watertight: openEdges === 0 && nonManifoldEdges === 0 && unpairedDirected === 0 && degenerate === 0,
  };
}

// Face normal (unit) of a triangle given as 9 flat numbers.
export function triNormal(t) {
  const ux = t[3] - t[0], uy = t[4] - t[1], uz = t[5] - t[2];
  const wx = t[6] - t[0], wy = t[7] - t[1], wz = t[8] - t[2];
  let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
  const len = Math.hypot(nx, ny, nz) || 1;
  return [nx / len, ny / len, nz / len];
}
