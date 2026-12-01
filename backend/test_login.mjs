const res = await fetch('http://localhost:3000/api/v1/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ identificador: 'demo.login', password: 'Contrasena123!' }),
});
console.log('Status:', res.status);
console.log(await res.text());