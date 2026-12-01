const argon2 = require('argon2');
const fs = require('fs');

const users = [
  { id: 'b1000001-0000-0000-0000-000000000001', username: 'admin', email: 'admin.sigd@iestpsuiza.edu.pe', hash: '$argon2id$v=19$m=65536,p=4,t=3$B3iE9ZpjMdwL3taXJzK5tw$sMc3WbYU9Lb99F8zypF2wKLEJX2mcBquEwepM0s2Jyc' },
  { id: 'b1000002-0000-0000-0000-000000000002', username: 'director', email: 'direccion@iestpsuiza.edu.pe', hash: '$argon2id$v=19$m=65536,p=4,t=3$0eDOrQZFRfA+VhGTo1vjSg$Qjn3IGLQYyiZcsnKw0NNSBuVsHE1kTbG98RGpJsPaaw' },
  { id: 'b1000003-0000-0000-0000-000000000003', username: 'docente', email: 'docente@iestpsuiza.edu.pe', hash: '$argon2id$v=19$m=65536,p=4,t=3$HIUV4YJhDdTJU8uY4KLMHg$Io9xr0kGvK8HleVmADUay7uo1ZOS0ep+aPqfYOW0258' },
  { id: 'b1000004-0000-0000-0000-000000000004', username: 'mesapartes', email: 'mesapartes@iestpsuiza.edu.pe', hash: '$argon2id$v=19$m=65536,p=4,t=3$ekwqPT1HgOinp4bM2qrq0w$U+yva469J0MDAvzkJjcdcht7XkZhjO+QFceoC239maw' },
  { id: 'b1000005-0000-0000-0000-000000000005', username: 'estudiante', email: 'estudiante@iestpsuiza.edu.pe', hash: '$argon2id$v=19$m=65536,p=4,t=3$VwSC6nDAaLiAIjtJNQXKkw$rx1eHCKNXMhMacTPfbvB0c1HiB1A/vCqypR3PeWejLE' },
  { id: 'b1000006-0000-0000-0000-000000000006', username: 'sistema', email: 'sistema@sigd.gob.pe', hash: '$argon2id$v=19$m=65536,t=3,p=4$c2lnZF9hdXRoX3NhbHRfMQ$951YaDkH0Om0O6Jzgn2kaYkbwDmPgccFpmYU2xhwrS4' },
  { id: 'b1000007-0000-0000-0000-000000000007', username: 'usuario.prueba', email: 'usuario.prueba@example.com', hash: '$argon2id$v=19$m=65536,t=3,p=4$c2lnZF9hdXRoX3NhbHRfMQ$951YaDkH0Om0O6Jzgn2kaYkbwDmPgccFpmYU2xhwrS4' },
];

(async () => {
  const candidates = ['Suiza2026', 'admin', 'Admin123', 'password', 'demo123', '123456'];
  for (const c of candidates) {
    console.log('--- Password:', c);
    for (const u of users) {
      try {
        const ok = await argon2.verify(u.hash, c);
        if (ok) {
          console.log(`  MATCH ${u.username} (${u.email}): hash=${u.hash.slice(0,40)}...`);
        }
      } catch (e) {}
    }
  }
})();