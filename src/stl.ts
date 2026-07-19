import type { TriMesh } from './geometry';

/** Binary STL. Units are mm (the slicer convention). */
export function toBinarySTL(mesh: TriMesh, name: string): Blob {
  const triCount = mesh.indices.length / 3;
  const buf = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buf);
  const header = new TextEncoder().encode(`boxed ${name}`.slice(0, 79));
  new Uint8Array(buf, 0, header.length).set(header);
  view.setUint32(80, triCount, true);

  let off = 84;
  const p = mesh.positions;
  for (let t = 0; t < triCount; t++) {
    const [a, b, c] = [mesh.indices[t * 3], mesh.indices[t * 3 + 1], mesh.indices[t * 3 + 2]];
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    const bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2];
    const cx = p[c * 3], cy = p[c * 3 + 1], cz = p[c * 3 + 2];
    // Face normal = (b-a) × (c-a), normalized.
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    for (const v of [nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz]) {
      view.setFloat32(off, v, true);
      off += 4;
    }
    view.setUint16(off, 0, true);
    off += 2;
  }
  return new Blob([buf], { type: 'model/stl' });
}

export function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
