UPDATE sigd_doc.firma_digital_demo
SET sha256_firmado = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
WHERE cvd = 'CVD-2026-RD-000412-892F'
  AND sha256_firmado = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
