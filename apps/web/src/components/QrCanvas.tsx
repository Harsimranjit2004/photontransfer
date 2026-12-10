import { useEffect, useRef } from "react";

interface Props {
  modules: Uint8Array | null;
  size: number;
  /** Available square, in CSS pixels. */
  box: number;
  label?: string;
}

/**
 * Draws a QR matrix with every module an exact integer number of device pixels.
 * No smoothing, no fractional scaling: blurry module edges cost decode rate.
 */
export function QrCanvas({ modules, size, box, label }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const small = useRef<HTMLCanvasElement | null>(null);
  const dpr = window.devicePixelRatio || 1;
  const total = size + 8; // four-module quiet zone on each side
  const scale = Math.max(1, Math.floor((box * dpr) / total));
  const px = total * scale;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !modules) return;
    if (!small.current) small.current = document.createElement("canvas");
    const s = small.current;
    if (s.width !== total) s.width = s.height = total;
    const sctx = s.getContext("2d")!;
    const img = sctx.createImageData(total, total);
    const d = new Uint32Array(img.data.buffer);
    d.fill(0xffffffff);
    for (let r = 0; r < size; r++) {
      const row = (r + 4) * total + 4;
      for (let c = 0; c < size; c++) if (modules[r * size + c]) d[row + c] = 0xff000000;
    }
    sctx.putImageData(img, 0, 0);
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(s, 0, 0, px, px);
  }, [modules, size, total, px]);

  return (
    <canvas
      ref={ref}
      width={px}
      height={px}
      style={{ width: px / dpr, height: px / dpr }}
      role="img"
      aria-label={label ?? "Animated QR code transmission"}
      data-testid="qr-canvas"
      data-scale={scale}
    />
  );
}
