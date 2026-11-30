import { QRCodeSVG } from "qrcode.react";
import { normalizarUrlParaQrMovil } from "../../utils/urlVerificacionQr";

interface QrCodeViewProps {
  value: string;
  size?: number;
  className?: string;
  ariaLabel?: string;
}

export default function QrCodeView({
  value,
  size = 200,
  className = "",
  ariaLabel = "Código QR de verificación digital",
}: QrCodeViewProps) {
  const valorQrMovil = normalizarUrlParaQrMovil(value);
  return (
    <QRCodeSVG
      value={valorQrMovil}
      size={size}
      level="M"
      includeMargin
      role="img"
      aria-label={ariaLabel}
      className={`inline-block select-none bg-white ${className}`}
    />
  );
}
