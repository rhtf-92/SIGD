const users = [
  'admin','director','docente','mesapartes','estudiante','sistema','usuario.prueba','60014235'
];
const pw = 'Suiza2026';
(async () => {
  for (const u of users) {
    const res = await fetch('http://localhost:3000/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identificador: u, password: pw }),
    });
    const text = await res.text();
    console.log(u, '->', res.status, text.slice(0, 120));
  }
})();