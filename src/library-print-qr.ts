import QRCode, { type BitMatrix } from "qrcode";
import { BinaryBitmap, HybridBinarizer, QRCodeReader, RGBLuminanceSource } from "@zxing/library";

const masks = [0, 1, 2, 3, 4, 5, 6, 7] as const;
const quietModules = 4;

// Some ISO-valid masks resemble finder patterns to the camera's ZXing detector.
// Read the proposed symbol as a normal scan, including its quiet zone.
function readable(modules: BitMatrix, expected: string, pitch: number, angle = 0) {
  const side = Math.ceil((modules.size + 2 * quietModules) * pitch * (angle ? 1.1 : 1));
  const pixels = new Uint8ClampedArray(side * side);
  const scaleX = Math.cos(angle) / pitch, scaleY = Math.sin(angle) / pitch;
  for (let y = 0; y < side; y++) {
    const dy = y + .5 - side / 2;
    for (let x = 0; x < side; x++) {
      const dx = x + .5 - side / 2;
      const col = Math.floor(dx * scaleX + dy * scaleY + modules.size / 2);
      const row = Math.floor(dy * scaleX - dx * scaleY + modules.size / 2);
      const dark = row >= 0 && col >= 0 && row < modules.size && col < modules.size && modules.get(row, col);
      pixels[y * side + x] = dark ? 0 : 255;
    }
  }
  const bitmap = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(pixels, side, side)));
  try { return new QRCodeReader().decode(bitmap).getText() === expected; }
  catch { return false; }
}

export function scanTestedLibraryQR(payload: string) {
  const passes = ({ modules }: QRCode.QRCode) => {
    if (!readable(modules, payload, 5)) return false;
    const width = modules.size + 2 * quietModules;
    // A 30 mm label at common print resolutions and a smaller, tilted camera view.
    return readable(modules, payload, 30 * 216 / 25.4 / width) &&
      readable(modules, payload, 30 * 300 / 25.4 / width) &&
      readable(modules, payload, 3.5, 3.5 * Math.PI / 180);
  };
  for (const level of ["H", "Q", "M"] as const) {
    const preferred = QRCode.create(payload, { errorCorrectionLevel: level });
    if (passes(preferred)) return preferred;
    for (const maskPattern of masks) {
      if (maskPattern === preferred.maskPattern) continue;
      const candidate = QRCode.create(payload, { errorCorrectionLevel: level, maskPattern });
      if (passes(candidate)) return candidate;
    }
  }
  throw new Error("도서 QR을 인쇄하기 전에 판독 가능한 라벨을 만들지 못했습니다.");
}

export function libraryQrProof(payload: string) {
  const { modules } = scanTestedLibraryQR(payload);
  const pitch = 4;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (modules.size + 2 * quietModules) * pitch;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("이 브라우저에서 QR 미리보기를 열지 못했습니다.");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  for (let row = 0; row < modules.size; row++) {
    for (let column = 0; column < modules.size; column++) {
      if (modules.get(row, column)) context.fillRect((column + quietModules) * pitch, (row + quietModules) * pitch, pitch, pitch);
    }
  }
  return canvas.toDataURL();
}
