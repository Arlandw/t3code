import { expect, it } from "vite-plus/test";
import JSZip from "jszip";
import { analyze, importParts } from "./parse";

function boxPositions(w: number, h: number, d: number, dx: number) {
  const [x0, x1] = [dx - w / 2, dx + w / 2];
  const [y0, y1] = [-h / 2, h / 2];
  const [z0, z1] = [-d / 2, d / 2];
  const q = (a: number[], b: number[], c: number[], e: number[]) => [
    ...a,
    ...b,
    ...c,
    ...a,
    ...c,
    ...e,
  ];
  return new Float32Array([
    ...q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]),
    ...q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]),
    ...q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]),
    ...q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]),
    ...q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]),
    ...q([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]),
  ]);
}

it("checks winding before reporting enclosed volume", () => {
  const positions = boxPositions(40, 30, 20, 10000);
  const model = analyze("block.stl", [{ name: "block", positions }]);
  expect(model.size).toEqual([40, 30, 20]);
  expect(model.parts[0]).toMatchObject({ area: 5200, volume: 24000 });
  const open = analyze("panel.stl", [{ name: "panel", positions: positions.slice(9) }]);
  expect(open.parts[0]?.volume).toBeNull();
});

it("reads 3MF assemblies with referenced parts, scaled units and reflected transforms", async () => {
  const zip = new JSZip();
  zip.file(
    "3D/3dmodel.model",
    '<model unit="inch"><resources><object id="1"><components><component p:path="/3D/Objects/block.model" objectid="2" /></components></object></resources><build><item objectid="1"/><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 3 0 0"/></build></model>',
  );
  zip.file(
    "3D/Objects/block.model",
    '<model><resources><object id="2"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object></resources></model>',
  );
  const parts = await importParts({
    name: "test.3mf",
    bytes: await zip.generateAsync({ type: "arraybuffer" }),
  });
  const model = analyze("test.3mf", parts);
  expect(parts).toHaveLength(2);
  expect(model.size[0]).toBeCloseTo(76.2);
  expect(model.parts[1]?.area).toBeCloseTo(25.4 ** 2 / 2);
});
