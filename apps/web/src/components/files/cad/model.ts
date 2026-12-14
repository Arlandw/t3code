import type { analyze } from "./parse";

export type Point = [number, number, number];
export type Model = ReturnType<typeof analyze>;
export type CameraView = { offset: Point; target: Point; zoom: number };
export type ImportRequest = { name: string; bytes: ArrayBuffer };
export const maxBytes = 50 * 1024 * 1024;
export const format = (v: number) =>
  Number(v.toPrecision(6)).toLocaleString(undefined, { maximumSignificantDigits: 6 });
export const xyz = (p: Point) => p.map((v, i) => `${"XYZ"[i]} ${format(v)}`).join(" · ");
