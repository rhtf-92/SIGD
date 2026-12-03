const argon2 = require('argon2');
const hashes = [
  '$argon2id$v=19$m=65536,p=4,t=3$B3iE9ZpjMdwL3taXJzK5tw$sMc3WbYU9Lb99F8zypF2wKLEJX2mcBquEwepM0s2Jyc',
  '$argon2id$v=19$m=65536,p=4,t=3$0eDOrQZFRfA+VhGTo1vjSg$Qjn3IGLQYyiZcsnKw0NNSBuVsHE1kTbG98RGpJsPaaw',
  '$argon2id$v=19$m=65536,p=4,t=3$HIUV4YJhDdTJU8uY4KLMHg$Io9xr0kGvK8HleVmADUay7uo1ZOS0ep+aPqfYOW0258',
  '$argon2id$v=19$m=65536,p=4,t=3$ekwqPT1HgOinp4bM2qrq0w$U+yva469J0MDAvzkJjcdcht7XkZhjO+QFceoC239maw',
  '$argon2id$v=19$m=65536,p=4,t=3$VwSC6nDAaLiAIjtJNQXKkw$rx1eHCKNXMhMacTPfbvB0c1HiB1A/vCqypR3PeWejLE',
  '$argon2id$v=19$m=65536,t=3,p=4$USER1$salt12345678901234',
];
(async () => {
  for (const pw of ['Suiza2026', 'admin', 'Admin123', 'password', 'demo123', '123456']) {
    console.log('Password:', pw);
    for (const h of hashes) {
      try {
        const ok = await argon2.verify(h, pw);
        if (ok) console.log('  MATCH ->', h.split('$')[6], h.slice(0,45));
      } catch (e) {
        // ignore fallback hashes that fail native
      }
    }
  }
})();