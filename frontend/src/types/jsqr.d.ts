declare module "jsqr" {
  export interface QRCodeResult {
    data: string;
    binaryData: number[];
  }

  export default function jsQR(
    data: Uint8ClampedArray,
    width: number,
    height: number,
    options?: {
      inversionAttempts?: "dontInvert" | "onlyInvert" | "attemptBoth" | "invertFirst";
    },
  ): QRCodeResult | null;
}
