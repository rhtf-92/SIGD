import fs from 'node:fs';

const txt = fs.readFileSync('../frontend/src/data/catalogoDocumentalTupa2026.ts', 'utf8');
const ur = [...txt.matchAll(/"unidadResponsable":\s*"([^"]+)"/g)].map(x => x[1]);
console.log('UNIDADES RESPONSABLES (COUNT ' + ur.length + '):', [...new Set(ur)]);

const ar = [...txt.matchAll(/"autoridadResolutiva":\s*"([^"]+)"/g)].map(x => x[1]);
console.log('AUTORIDADES RESOLUTIVAS (COUNT ' + ar.length + '):', [...new Set(ar)]);

// Check tipos documentales finales / naturaleza del tramite
const rubros = [...txt.matchAll(/"rubro":\s*"([^"]+)"/g)].map(x => x[1]);
console.log('RUBROS:', [...new Set(rubros)]);
