import forge from 'node-forge';
import fs from 'node:fs';
fs.mkdirSync('/app/certs', { recursive: true });
const keys = forge.pki.rsa.generateKeyPair(2048);
const cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = '01' + forge.util.bytesToHex(forge.random.getBytesSync(8));
cert.validity.notBefore = new Date();
cert.validity.notAfter = new Date(Date.now() + 2 * 365 * 24 * 3600 * 1000);
const attrs = [
  { name: 'commonName', value: 'Director General IESTP Suiza' },
  { name: 'organizationName', value: 'IESTP Suiza' },
  { name: 'countryName', value: 'PE' },
];
cert.setSubject(attrs); cert.setIssuer(attrs);
cert.setExtensions([
  { name: 'basicConstraints', cA: false },
  { name: 'keyUsage', digitalSignature: true, nonRepudiation: true },
]);
cert.sign(keys.privateKey, forge.md.sha256.create());
const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], 'demo-p12-2026', { algorithm: '3des' });
fs.writeFileSync('/app/certs/firmante-demo.p12', Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'));
console.log('Certificado creado: /app/certs/firmante-demo.p12 (clave: demo-p12-2026)');
