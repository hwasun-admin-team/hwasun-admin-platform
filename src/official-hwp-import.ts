import { Inflate } from "fflate";
/** HWP streams may contain zero padding after DEFLATE, which browser DecompressionStream rejects. */
export function inflateOfficialSection(data: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  let finished = false;
  const stream = new Inflate((chunk, last) => {
    size += chunk.length;
    if (size > 50 * 1024 * 1024)
      throw new Error("HWP 본문이 허용 크기를 초과했습니다.");
    chunks.push(chunk);
    finished = last;
  });
  for (let offset = 0; offset < data.length && !finished; offset += 4096)
    stream.push(
      data.slice(offset, offset + 4096),
      offset + 4096 >= data.length,
    );
  if (!finished) throw new Error("HWP 압축 본문이 불완전합니다.");
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}
/** Local HWP5 text projection. Original bytes, tables, signatures and seals are never uploaded or copied. */
export async function readOfficialHwp(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024)
    throw new Error("20MB 이하의 HWP 문서를 선택해 주세요.");
  const b = new Uint8Array(await file.arrayBuffer()),
    v = new DataView(b.buffer);
  const fail = () => {
    throw new Error(
      "HWP 본문을 읽지 못했습니다. 암호·손상·형식을 확인하거나 원본에서 본문을 복사해 주세요.",
    );
  };
  if (
    b.length < 512 ||
    ![0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].every(
      (n, i) => b[i] === n,
    )
  )
    return fail();
  const u = (n: number) => {
    if (n < 0 || n + 4 > b.length) return fail();
    return v.getUint32(n, true);
  };
  const sectorSize = 2 ** v.getUint16(30, true),
    miniSize = 2 ** v.getUint16(32, true);
  if (![512, 4096].includes(sectorSize) || miniSize !== 64) return fail();
  const sector = (n: number) => {
    const start = (n + 1) * sectorSize;
    if (!Number.isInteger(n) || start < 0 || start + sectorSize > b.length)
      return fail();
    return b.slice(start, start + sectorSize);
  };
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const n = u(76 + i * 4);
    if (n < 0xfffffffa) fatSectors.push(n);
  }
  let difat = u(68);
  const difatSeen = new Set<number>();
  for (let i = 0; i < u(72); i++) {
    if (difatSeen.has(difat)) return fail();
    difatSeen.add(difat);
    const data = sector(difat),
      dv = new DataView(data.buffer);
    for (let j = 0; j < sectorSize / 4 - 1; j++) {
      const n = dv.getUint32(j * 4, true);
      if (n < 0xfffffffa) fatSectors.push(n);
    }
    difat = dv.getUint32(sectorSize - 4, true);
  }
  const fat: number[] = [];
  for (const n of fatSectors) {
    const data = sector(n),
      dv = new DataView(data.buffer);
    for (let i = 0; i < data.length; i += 4) fat.push(dv.getUint32(i, true));
  }
  const concat = (chunks: Uint8Array[]) => {
    const size = chunks.reduce((a, c) => a + c.length, 0);
    if (size > 80 * 1024 * 1024) return fail();
    const result = new Uint8Array(size);
    let offset = 0;
    for (const c of chunks) {
      result.set(c, offset);
      offset += c.length;
    }
    return result;
  };
  const chain = (
    first: number,
    table: number[],
    get: (n: number) => Uint8Array,
  ) => {
    const seen = new Set<number>(),
      chunks: Uint8Array[] = [];
    let n = first;
    while (n < 0xfffffffa) {
      if (
        seen.has(n) ||
        seen.size > Math.ceil(b.length / 64) ||
        n >= table.length
      )
        return fail();
      seen.add(n);
      chunks.push(get(n));
      n = table[n];
    }
    return concat(chunks);
  };
  const directory = chain(u(48), fat, sector),
    dv = new DataView(directory.buffer),
    decoder = new TextDecoder("utf-16le");
  const entries: { name: string; type: number; first: number; size: number }[] =
    [];
  for (let i = 0; i + 128 <= directory.length; i += 128) {
    const len = dv.getUint16(i + 64, true);
    if (len >= 2 && len <= 64) {
      const size = Number(dv.getBigUint64(i + 120, true));
      if (size > 80 * 1024 * 1024) return fail();
      entries.push({
        name: decoder.decode(directory.slice(i, i + len - 2)),
        type: directory[i + 66],
        first: dv.getUint32(i + 116, true),
        size,
      });
    }
  }
  const root = entries.find((e) => e.type === 5);
  if (!root) return fail();
  const mini = chain(root.first, fat, sector),
    miniFatBytes = chain(u(60), fat, sector),
    miniFat: number[] = [];
  const md = new DataView(miniFatBytes.buffer);
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4)
    miniFat.push(md.getUint32(i, true));
  const read = (e: (typeof entries)[number]) =>
    (e.size < 4096
      ? chain(e.first, miniFat, (n) => {
          if (n * 64 + 64 > mini.length) return fail();
          return mini.slice(n * 64, n * 64 + 64);
        })
      : chain(e.first, fat, sector)
    ).slice(0, e.size);
  const header = entries.find((e) => e.name === "FileHeader");
  if (!header) return fail();
  const hb = read(header);
  if (
    hb.length < 40 ||
    !new TextDecoder().decode(hb.slice(0, 17)).startsWith("HWP Document File")
  )
    return fail();
  const flags = new DataView(hb.buffer).getUint32(36, true);
  if (flags & 2 || flags & 4) return fail();
  const sections = entries
    .filter((e) => /^Section\d+$/.test(e.name) && e.type === 2)
    .sort((a, b) => Number(a.name.slice(7)) - Number(b.name.slice(7)));
  if (!sections.length || sections.length > 500) return fail();
  const lines: string[] = [];
  let total = 0;
  for (const e of sections) {
    let data: Uint8Array = read(e);
    if (flags & 1) {
      try {
        data = inflateOfficialSection(data);
      } catch {
        return fail();
      }
    }
    const view = new DataView(data.buffer);
    let pos = 0;
    while (pos + 4 <= data.length) {
      const head = view.getUint32(pos, true);
      pos += 4;
      const tag = head & 1023;
      let size = head >>> 20;
      if (size === 4095) {
        if (pos + 4 > data.length) return fail();
        size = view.getUint32(pos, true);
        pos += 4;
      }
      if (pos + size > data.length) return fail();
      if (tag === 67) {
        const codes: number[] = [];
        for (let j = pos; j + 1 < pos + size; j += 2) {
          const code = view.getUint16(j, true);
          if (code === 13 || code === 10) {
            codes.push(10);
            continue;
          }
          if (code === 9) {
            codes.push(9);
            j += 14;
            continue;
          }
          if (code < 32) {
            if (
              [1, 2, 3, 11, 12, 14, 15, 16, 17, 18, 21, 22, 23].includes(code)
            )
              j += 14;
            continue;
          }
          codes.push(code);
        }
        const line = Array.from(codes, (c) => String.fromCharCode(c))
          .join("")
          .trim();
        if (line) {
          total += line.length;
          if (total > 500000) return fail();
          lines.push(line);
        }
      }
      pos += size;
    }
  }
  return lines.join("\n");
}
