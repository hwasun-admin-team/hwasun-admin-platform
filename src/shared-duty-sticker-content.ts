// Persist only the text and permitted formatting nodes, never HTML or element attributes.
const tags = new Set(["b", "strong", "i", "em", "u", "s", "strike", "ul", "li", "div", "p", "br"]);
type Block = string | [string, ...Block[]];
export type StickerContent = { temporary?: boolean; blocks: Block[]; images: string[] };

function validBlock(value: unknown, depth: number): boolean {
  return typeof value === "string" || (depth < 32 && Array.isArray(value) && tags.has(value[0])
    && value.slice(1).every(child => validBlock(child, depth + 1)));
}

export function validContent(value: unknown): value is StickerContent {
  const data = value as Partial<StickerContent> | null;
  return !!data && (data.temporary === undefined || typeof data.temporary === "boolean") &&
    Array.isArray(data.blocks) && data.blocks.every(block => validBlock(block, 0)) &&
    Array.isArray(data.images) && data.images.length <= 4 && data.images.every(url =>
      typeof url === "string" && url.length <= 200000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(url));
}

export function readBlocks(parent: Node): Block[] {
  const blocks: Block[] = [];
  for (const node of Array.from(parent.childNodes)) {
    if (node instanceof Text) blocks.push(node.data);
    if (!(node instanceof HTMLElement)) continue;
    const tag = node.localName;
    const children = readBlocks(node);
    if (tags.has(tag)) blocks.push([tag, ...children]);
    else blocks.push(...children);
  }
  return blocks;
}

export function restoreText(field: HTMLElement, text: string, content?: StickerContent | null) {
  function makeNode(block: Block): Node {
    if (typeof block === "string") return document.createTextNode(block);
    const [tag, ...children] = block;
    const node = document.createElement(tags.has(tag) ? tag : "span");
    node.append(...children.map(makeNode));
    return node;
  }
  if (content?.blocks.length) field.replaceChildren(...content.blocks.map(makeNode));
  else field.textContent = text;
}

export async function stickerImage(file: File) {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 20000000) {
    throw new Error("20MB 이하의 PNG, JPG, WebP 이미지를 선택해 주세요.");
  }
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    if (file.size < 149000) {
      const reader = new FileReader();
      return await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    for (const bound of [1440, 1024, 720, 480]) {
      const scale = Math.min(1, bound / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL("image/jpeg", .82);
      if (data.length <= 200000) return data;
    }
    throw new Error("이미지가 너무 큽니다. 더 작은 사진을 선택해 주세요.");
  } finally {
    URL.revokeObjectURL(image.src);
  }
}
