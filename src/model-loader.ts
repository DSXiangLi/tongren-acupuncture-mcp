/**
 * model-loader.ts — BodyParts3D 分块加载
 * Ported from tcm-3d/app/model-download.ts (MIT License)
 * Modified to load from local data/models/ directory
 */
import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Atlas, AnatomyPart } from "./anatomy.ts";

/** Decode a model chunk response into raw ArrayBuffer */
export async function decodeModelResponse(
  response: Response,
  expectedBytes: number,
  compressed: boolean
): Promise<ArrayBuffer> {
  const buffer = await response.arrayBuffer();
  if (compressed && typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("gzip");
    const stream = new Blob([buffer]).stream().pipeThrough(ds);
    const decoded = await new Response(stream).arrayBuffer();
    return decoded;
  }
  return buffer;
}

/** Load a chunk from local data/models/ directory */
export async function loadChunk(
  chunkIndex: number,
  modelsDir: string = "/data/models"
): Promise<ArrayBuffer> {
  const url = `${modelsDir}/body-${chunkIndex}.bin`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load chunk ${chunkIndex}: ${response.status}`);
  }
  return response.arrayBuffer();
}

/** Build geometries from a loaded chunk buffer */
export function buildGeometriesFromChunk(
  buffer: ArrayBuffer,
  atlas: Atlas,
  chunkIndex: number
): Map<string, T.BufferGeometry[]> {
  const groups = new Map<string, T.BufferGeometry[]>();

  atlas.parts.forEach((part: AnatomyPart, i: number) => {
    if (part.chunk !== chunkIndex || part.id === "FJ2815" || part.id === "FJ2813") return;

    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(new Float32Array(buffer, part.positions, part.vertexCount * 3), 3));
    g.setAttribute("normal", new T.BufferAttribute(new Int16Array(buffer, part.normals, part.vertexCount * 3), 3, true));
    g.setIndex(new T.BufferAttribute(new Uint32Array(buffer, part.indices, part.indexCount), 1));

    const bounds = new T.Box3(
      new T.Vector3().fromArray(part.bounds[0]),
      new T.Vector3().fromArray(part.bounds[1])
    );
    g.boundingBox = bounds.clone();
    g.computeBoundingSphere();

    const list = groups.get(part.system) ?? [];
    list.push(g);
    groups.set(part.system, list);
  });

  return groups;
}

/** Merge geometries per system and create meshes */
export function createSystemMeshes(
  groups: Map<string, T.BufferGeometry[]>,
  materials: Map<string, T.Material>
): { mesh: T.Mesh; system: string }[] {
  const meshes: { mesh: T.Mesh; system: string }[] = [];

  groups.forEach((geometries, system) => {
    const merged = mergeGeometries(geometries, false);
    if (!merged) return;
    const material = materials.get(system);
    if (!material) return;
    const mesh = new T.Mesh(merged, material);
    mesh.frustumCulled = false;
    meshes.push({ mesh, system });
  });

  return meshes;
}
