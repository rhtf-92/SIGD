INSERT INTO sigd_doc.tipo_documento (
    codigo,
    nombre,
    extension,
    mime_type,
    tamano_maximo_mb,
    exige_firma,
    vigente
) VALUES (
    'SOLICITUD',
    'Solicitud de trámite',
    'pdf',
    'application/pdf',
    20,
    FALSE,
    TRUE
)
ON CONFLICT (codigo) DO NOTHING;
