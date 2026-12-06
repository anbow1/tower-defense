import { readFileSync } from 'node:fs';

/** Parse a .glb file's JSON chunk and return the glTF object. */
export function readGlb(path: string): any {
  const buf = readFileSync(path);
  if (buf.length < 20) throw new Error(`${path}: file too small to be a glb`);
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'glTF') throw new Error(`${path}: bad magic ${JSON.stringify(magic)}`);
  if (buf.readUInt32LE(4) !== 2) throw new Error(`${path}: unsupported glTF version`);
  const chunkLength = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) throw new Error(`${path}: first chunk is not JSON`);
  const json = buf.toString('utf8', 20, 20 + chunkLength);
  return JSON.parse(json);
}

/** True if childName is reachable through node.children from ancestorName. */
export function isDescendant(gltf: any, ancestorName: string, childName: string): boolean {
  const nodes: any[] = gltf.nodes ?? [];
  const start = nodes.find((n) => n.name === ancestorName);
  if (!start) return false;
  const stack = [...(start.children ?? [])];
  while (stack.length > 0) {
    const index = stack.pop() as number;
    const node = nodes[index];
    if (!node) continue;
    if (node.name === childName) return true;
    stack.push(...(node.children ?? []));
  }
  return false;
}