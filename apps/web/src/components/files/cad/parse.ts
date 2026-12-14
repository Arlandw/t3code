import type { Mesh } from "three";
import type { ImportRequest } from "./model";

const decoder = new TextDecoder();
const maxTriangles = 1_100_000;
const unitScale: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};
const check: (ok: unknown) => asserts ok = (ok) => {
  if (!ok) throw new Error("Invalid or oversized mesh");
};

type Mat4 = Float64Array;
const scaleMat = (s: number): Mat4 =>
  new Float64Array([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]);

function mulMat(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    const o = c * 4;
    for (let r = 0; r < 4; r++)
      out[o + r] =
        a[r]! * b[o]! + a[4 + r]! * b[o + 1]! + a[8 + r]! * b[o + 2]! + a[12 + r]! * b[o + 3]!;
  }
  return out;
}

function trsMat(t: number[], q: number[], s: number[]): Mat4 {
  const [qx, qy, qz, qw] = q as [number, number, number, number];
  const [sx, sy, sz] = s as [number, number, number];
  const [x2, y2, z2] = [qx * 2, qy * 2, qz * 2];
  const [xx, xy, xz, yy, yz, zz] = [qx * x2, qx * y2, qx * z2, qy * y2, qy * z2, qz * z2];
  const [wx, wy, wz] = [qw * x2, qw * y2, qw * z2];
  return new Float64Array([
    (1 - yy - zz) * sx,
    (xy + wz) * sx,
    (xz - wy) * sx,
    0,
    (xy - wz) * sy,
    (1 - xx - zz) * sy,
    (yz + wx) * sy,
    0,
    (xz + wy) * sz,
    (yz - wx) * sz,
    (1 - xx - yy) * sz,
    0,
    t[0]!,
    t[1]!,
    t[2]!,
    1,
  ]);
}

const det3 = (m: Mat4) =>
  m[0]! * (m[5]! * m[10]! - m[9]! * m[6]!) -
  m[4]! * (m[1]! * m[10]! - m[9]! * m[2]!) +
  m[8]! * (m[1]! * m[6]! - m[5]! * m[2]!);

export type RawPart = { name: string; positions: Float32Array<ArrayBuffer> };
type Add = (name: string, v: ArrayLike<number>, indices?: ArrayLike<number>, m?: Mat4) => void;

async function stl(bytes: ArrayBuffer, add: Add) {
  check(bytes.byteLength >= 84);
  const view = new DataView(bytes);
  const faces = view.getUint32(80, true);
  if (84 + faces * 50 === bytes.byteLength) {
    check(faces > 0 && faces <= maxTriangles);
    const pos = new Float32Array(faces * 9);
    for (let f = 0, s = 96, d = 0; f < faces; f++, s += 50, d += 9)
      for (let k = 0; k < 9; k++) pos[d + k] = view.getFloat32(s + k * 4, true);
    return add("", pos);
  }
  const data = new Uint8Array(bytes);
  check(!data.includes(0));
  let start = data[0] === 239 && data[1] === 187 && data[2] === 191 ? 3 : 0;
  while (start < data.length && data[start]! <= 32) start++;
  check(decoder.decode(data.subarray(start, start + 5)) === "solid");
  const { STLLoader } = await import("three/addons/loaders/STLLoader.js");
  const mesh = new STLLoader().parse(start ? bytes.slice(start) : bytes);
  const pos = mesh.getAttribute("position").array;
  if (mesh.groups.length > 1) {
    for (const [i, g] of mesh.groups.entries())
      if (g.count) add(`Solid ${i + 1}`, pos.slice(3 * g.start, 3 * (g.start + g.count)));
  } else add("", pos);
}

type Glb = {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: {
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }[];
  meshes: {
    name?: string;
    primitives: { mode?: number; indices?: number; attributes: { POSITION: number } }[];
  }[];
  accessors: {
    bufferView: number;
    componentType: number;
    count: number;
    type: string;
    byteOffset?: number;
    sparse?: unknown;
  }[];
  bufferViews: { buffer: number; byteLength: number; byteOffset?: number; byteStride?: number }[];
};

// Read static geometry only. Never resolve external buffers, textures or scripts.
function glb(bytes: ArrayBuffer, add: Add) {
  const view = new DataView(bytes);
  const u32 = (i: number) => view.getUint32(i, true);
  check(
    u32(0) === 0x46546c67 && u32(4) === 2 && u32(8) === bytes.byteLength && u32(16) === 0x4e4f534a,
  );
  const doc: Glb = JSON.parse(decoder.decode(new Uint8Array(bytes, 20, u32(12))));
  const bin = 28 + u32(12);
  const binLen = u32(bin - 8);
  check(u32(bin - 4) === 0x004e4942 && bin + binLen <= bytes.byteLength);
  const read = (id: number, pos: boolean) => {
    const a = doc.accessors[id]!;
    const b = doc.bufferViews[a.bufferView]!;
    const w = pos ? 12 : a.componentType === 5121 ? 1 : a.componentType === 5123 ? 2 : 4;
    const stride = b.byteStride ?? w;
    const offset = a.byteOffset ?? 0;
    const start = b.byteOffset ?? 0;
    check(
      !a.sparse &&
        b.buffer === 0 &&
        Number.isSafeInteger(a.count) &&
        a.count > 0 &&
        a.count <= 3 * maxTriangles &&
        (pos
          ? a.componentType === 5126 && a.type === "VEC3"
          : a.type === "SCALAR" && [5121, 5123, 5125].includes(a.componentType)) &&
        [start, offset, stride, b.byteLength].every((n) => Number.isSafeInteger(n) && n >= 0) &&
        stride >= w &&
        offset + (a.count - 1) * stride + w <= b.byteLength &&
        start + b.byteLength <= binLen,
    );
    const out = pos ? new Float32Array(3 * a.count) : new Uint32Array(a.count);
    for (let i = 0; i < a.count; i++) {
      const at = bin + start + offset + i * stride;
      if (pos) for (let j = 0; j < 3; j++) out[i * 3 + j] = view.getFloat32(at + j * 4, true);
      else out[i] = w === 1 ? view.getUint8(at) : w === 2 ? view.getUint16(at, true) : u32(at);
    }
    return out;
  };
  const seen = new Set<number>();
  const visit = (id: number, parent: Mat4) => {
    check(!seen.has(id));
    seen.add(id);
    const n = doc.nodes[id]!;
    const local = n.matrix
      ? new Float64Array(n.matrix)
      : trsMat(n.translation ?? [0, 0, 0], n.rotation ?? [0, 0, 0, 1], n.scale ?? [1, 1, 1]);
    const matrix = mulMat(parent, local);
    if (n.mesh !== undefined) {
      const mesh = doc.meshes[n.mesh]!;
      for (const p of mesh.primitives) {
        if ((p.mode ?? 4) !== 4) continue;
        add(
          mesh.name ?? "",
          read(p.attributes.POSITION, true),
          p.indices === undefined ? undefined : read(p.indices, false),
          matrix,
        );
      }
    }
    for (const child of n.children ?? []) visit(child, matrix);
  };
  // glTF is Y-up in meters; rotate +90° around X and scale ×1000 to Z-up millimeters.
  const axes = new Float64Array([1000, 0, 0, 0, 0, 0, 1000, 0, 0, -1000, 0, 0, 0, 0, 0, 1]);
  for (const id of doc.scenes[doc.scene ?? 0]!.nodes) visit(id, axes);
}

async function threeMF(bytes: ArrayBuffer, add: Add) {
  const [{ boundedZip }, { SaxesParser }] = await Promise.all([
    import("@t3tools/client-runtime/zip/bounded-zip"),
    import("saxes"),
  ]);
  const files = await boundedZip(bytes, 96 * 1024 * 1024, { totalLimit: 96 * 1024 * 1024 });
  const models = [...files].filter(([path]) => /\.model$/i.test(path));
  type Inst = { key: string; matrix: Mat4 };
  type Obj3D = { name: string; v: number[]; t: number[]; children: Inst[] };
  const objects = new Map<string, Obj3D>();
  const build: Inst[] = [];
  let units = 1;
  let count = 0;
  for (const [path, file] of models) {
    const name = path.toLowerCase().replace(/^\//, "");
    const root = name === "3d/3dmodel.model" || models.length === 1;
    let cur: Obj3D | undefined;
    const parser = new SaxesParser();
    parser.on("doctype", () => check(false));
    parser.on("opentag", ({ name: rawTag, attributes: attr }) => {
      const tag = rawTag.slice(rawTag.lastIndexOf(":") + 1);
      if (tag === "model" && root)
        check(Number.isFinite((units = unitScale[attr.unit ?? "millimeter"]!)));
      else if (tag === "object")
        objects.set(
          `${name}#${attr.id}`,
          (cur = { name: attr.name ?? "", v: [], t: [], children: [] }),
        );
      else if (tag === "vertex" && cur) {
        check(++count <= maxTriangles * 3);
        cur.v.push(Number(attr.x), Number(attr.y), Number(attr.z));
      } else if (tag === "triangle" && cur) {
        check(cur.t.length < maxTriangles * 3);
        cur.t.push(Number(attr.v1), Number(attr.v2), Number(attr.v3));
      } else if (tag === "component" || (tag === "item" && root)) {
        const matrix = scaleMat(1);
        if (attr.transform) {
          const m = attr.transform.trim().split(/\s+/).map(Number);
          check(m.length === 12 && m.every(Number.isFinite));
          // 3MF stores four XYZ columns; keep the affine row from identity.
          for (let i = 0; i < 12; i++) matrix[i + Math.floor(i / 3)] = m[i]!;
        }
        const target = (attr["p:path"] ?? name).toLowerCase().replace(/^\//, "");
        (tag === "component" ? cur!.children : build).push({
          key: `${target}#${attr.objectid}`,
          matrix,
        });
      }
    });
    parser.on("closetag", ({ name: rawTag }) => {
      if (cur && rawTag.slice(rawTag.lastIndexOf(":") + 1) === "object") cur = undefined;
    });
    parser.write(decoder.decode(file.bytes)).close();
  }
  let visits = 0;
  const visit = (inst: Inst, parent: Mat4, depth: number) => {
    check(++visits < 10_000 && depth < 64);
    const o = objects.get(inst.key)!;
    const transform = mulMat(parent, inst.matrix);
    if (o.t.length) add(o.name, o.v, o.t, transform);
    for (const child of o.children) visit(child, transform, depth + 1);
  };
  for (const inst of build) visit(inst, scaleMat(units), 0);
}

export async function importParts({ bytes, name }: ImportRequest) {
  const parts: RawPart[] = [];
  let triangles = 0;
  const add: Add = (label, v, indices, m) => {
    const count = indices?.length ?? v.length / 3;
    triangles += count / 3;
    check(count > 0 && count % 3 === 0 && triangles <= maxTriangles && parts.length < 1024);
    let pos: Float32Array<ArrayBuffer>;
    if (!indices && !m && v instanceof Float32Array && v.buffer instanceof ArrayBuffer) {
      pos = new Float32Array(v.buffer, v.byteOffset, v.length);
    } else {
      pos = new Float32Array(count * 3);
      const mirrored = Boolean(m && det3(m) < 0);
      for (let i = 0; i < count; i++) {
        const j = mirrored ? i + 2 - 2 * (i % 3) : i;
        const idx = indices ? indices[j]! : j;
        check(Number.isSafeInteger(idx) && idx >= 0 && idx * 3 + 2 < v.length);
        const [vx, vy, vz] = [v[idx * 3]!, v[idx * 3 + 1]!, v[idx * 3 + 2]!];
        pos[i * 3] = m ? m[0]! * vx + m[4]! * vy + m[8]! * vz + m[12]! : vx;
        pos[i * 3 + 1] = m ? m[1]! * vx + m[5]! * vy + m[9]! * vz + m[13]! : vy;
        pos[i * 3 + 2] = m ? m[2]! * vx + m[6]! * vy + m[10]! * vz + m[14]! : vz;
      }
    }
    for (let i = 0; i < pos.length; i++) {
      check(Math.abs(pos[i]!) < 1e12);
      if (pos[i] === 0) pos[i] = 0;
    }
    parts.push({ name: label.slice(0, 120) || String(parts.length + 1), positions: pos });
  };
  const ext = name.split(".").at(-1)?.toLowerCase();
  if (ext === "obj") {
    const { OBJLoader } = await import("three/addons/loaders/OBJLoader.js");
    for (const child of new OBJLoader().parse(decoder.decode(bytes)).children)
      if (child.type === "Mesh" && "geometry" in child)
        add(child.name, (child as Mesh).geometry.getAttribute("position").array);
  } else if (ext === "glb") glb(bytes, add);
  else if (ext === "3mf") await threeMF(bytes, add);
  else await stl(bytes, add);
  check(parts.length);
  return parts;
}

// Open-addressed typed-array edge table with backward-shift deletion: zero per-edge allocations.
function createEdgeTable(bits: Uint32Array) {
  let cap = 4096;
  let mask = cap - 1;
  let size = 0;
  let edgeA = new Int32Array(cap).fill(-1);
  let edgeB = new Int32Array(cap);
  let edgeH = new Int32Array(cap);
  let counts = new Int32Array(cap);
  const eq = (a: number, b: number) =>
    bits[a] === bits[b] && bits[a + 1] === bits[b + 1] && bits[a + 2] === bits[b + 2];

  const grow = () => {
    const [pA, pB, pH, pC] = [edgeA, edgeB, edgeH, counts];
    cap *= 2;
    mask = cap - 1;
    edgeA = new Int32Array(cap).fill(-1);
    edgeB = new Int32Array(cap);
    edgeH = new Int32Array(cap);
    counts = new Int32Array(cap);
    for (let i = 0; i < pA.length; i++) {
      if (pA[i]! < 0) continue;
      let s = pH[i]! & mask;
      while (edgeA[s]! >= 0) s = (s + 1) & mask;
      [edgeA[s], edgeB[s], edgeH[s], counts[s]] = [pA[i]!, pB[i]!, pH[i]!, pC[i]!];
    }
  };

  return {
    get size() {
      return size;
    },
    add(p: number, q: number): boolean {
      const cmp = bits[p]! - bits[q]! || bits[p + 1]! - bits[q + 1]! || bits[p + 2]! - bits[q + 2]!;
      if (cmp === 0) return true;
      const u = cmp < 0 ? p : q;
      const v = cmp < 0 ? q : p;
      const sign = cmp < 0 ? 1 : -1;
      let h = Math.imul(0x811c9dc5 ^ bits[u]!, 0x01000193);
      h = Math.imul(h ^ bits[u + 1]!, 0x01000193);
      h = Math.imul(h ^ bits[u + 2]!, 0x01000193);
      h = Math.imul(h ^ bits[v]!, 0x01000193);
      h = Math.imul(h ^ bits[v + 1]!, 0x01000193);
      h = Math.imul(h ^ bits[v + 2]!, 0x01000193);
      let s = h & mask;
      while (edgeA[s]! >= 0) {
        if (edgeH[s] === h && eq(edgeA[s]!, u) && eq(edgeB[s]!, v)) {
          if ((counts[s] = counts[s]! + sign) !== 0) return true;
          size--;
          let hole = s;
          let cur = (hole + 1) & mask;
          while (edgeA[cur]! >= 0) {
            const home = edgeH[cur]! & mask;
            if (((cur - home) & mask) >= ((cur - hole) & mask)) {
              [edgeA[hole], edgeB[hole], edgeH[hole], counts[hole]] = [
                edgeA[cur]!,
                edgeB[cur]!,
                edgeH[cur]!,
                counts[cur]!,
              ];
              hole = cur;
            }
            cur = (cur + 1) & mask;
          }
          edgeA[hole] = -1;
          return true;
        }
        s = (s + 1) & mask;
      }
      if (++size > 250_000) return false;
      [edgeA[s], edgeB[s], edgeH[s], counts[s]] = [u, v, h, sign];
      if (size * 3 >= cap * 2) grow();
      return true;
    },
  };
}

export function analyze(name: string, raw: RawPart[]) {
  const gMin = [Infinity, Infinity, Infinity];
  const gMax = [-Infinity, -Infinity, -Infinity];
  let triangles = 0;

  const parts = raw.map(({ name: partName, positions }) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        const v = positions[i + a]!;
        if (v === 0) positions[i + a] = 0;
        if (v < min[a]!) min[a] = v;
        if (v > max[a]!) max[a] = v;
      }
    }
    for (let a = 0; a < 3; a++) {
      if (min[a]! < gMin[a]!) gMin[a] = min[a]!;
      if (max[a]! > gMax[a]!) gMax[a] = max[a]!;
    }
    const [cx, cy, cz] = [
      (min[0]! + max[0]!) * 0.5,
      (min[1]! + max[1]!) * 0.5,
      (min[2]! + max[2]!) * 0.5,
    ];
    triangles += positions.length / 9;

    const edges = createEdgeTable(
      new Uint32Array(positions.buffer, positions.byteOffset, positions.length),
    );
    let closed = true;
    let area = 0;
    let volume = 0;
    for (let i = 0; i < positions.length; i += 9) {
      const [ax, ay, az] = [positions[i]!, positions[i + 1]!, positions[i + 2]!];
      const [bx, by, bz] = [positions[i + 3]! - ax, positions[i + 4]! - ay, positions[i + 5]! - az];
      const [dx, dy, dz] = [positions[i + 6]! - ax, positions[i + 7]! - ay, positions[i + 8]! - az];
      const [nx, ny, nz] = [by * dz - bz * dy, bz * dx - bx * dz, bx * dy - by * dx];
      area += Math.hypot(nx, ny, nz) * 0.5;
      volume += ((ax - cx) * nx + (ay - cy) * ny + (az - cz) * nz) / 6;
      if (closed) closed = edges.add(i, i + 3) && edges.add(i + 3, i + 6) && edges.add(i + 6, i);
    }
    if (!Number.isFinite(area) || !area) throw new Error("Empty mesh");
    return {
      name: partName,
      positions,
      bounds: [min[0]!, min[1]!, min[2]!, max[0]!, max[1]!, max[2]!] as [
        number,
        number,
        number,
        number,
        number,
        number,
      ],
      area,
      volume: closed && edges.size === 0 ? Math.abs(volume) : null,
    };
  });

  const center: [number, number, number] = [
    (gMin[0]! + gMax[0]!) * 0.5,
    (gMin[1]! + gMax[1]!) * 0.5,
    (gMin[2]! + gMax[2]!) * 0.5,
  ];
  let radiusSq = 0;
  for (const { positions } of parts) {
    for (let i = 0; i < positions.length; i += 3) {
      const d2 =
        (positions[i]! - center[0]) ** 2 +
        (positions[i + 1]! - center[1]) ** 2 +
        (positions[i + 2]! - center[2]) ** 2;
      if (d2 > radiusSq) radiusSq = d2;
    }
  }
  return {
    name,
    radius: Math.sqrt(radiusSq),
    parts,
    triangles,
    center,
    size: [gMax[0]! - gMin[0]!, gMax[1]! - gMin[1]!, gMax[2]! - gMin[2]!] as [
      number,
      number,
      number,
    ],
    unitless: !/\.(3mf|glb)$/i.test(name),
  };
}
