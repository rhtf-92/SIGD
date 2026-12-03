const bcrypt = require('bcrypt');
const hashes = [
  '$2b$10$66pASjvc3A1BNriw9rW0rerjl1mLYZ.WR6MfOGu0jmcTYjN9.Rcza',
  '$2b$10$tqqywNq21SCN.6Lq223CA.ACGO7b2kHyUNSu5vSoTZoSMLe0m4Gg6',
  '$2b$10$WKfsXQBPvLDxoMr60zFy4.NOVwPIJyUKD/efpthNIzdmXLjjEUkI6',
  '$2b$10$hQDINcAOm7a1aD5cMfV.MOxjnfY7KdNt7UJh8dRB7Phg54Mg08ytK'
];
for (const pw of ['Suiza2026', 'admin123', 'password', 'demo123', 'admin', '123456']) {
  console.log('Password:', pw);
  for (const h of hashes) {
    const valid = bcrypt.compareSync(pw, h);
    console.log('  Hash match:', valid);
  }
}