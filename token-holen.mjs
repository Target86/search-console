// Erzeugt einmalig ein Refresh-Token für den Search-Console-Abruf.
// Läuft auf dem eigenen Rechner (nicht in der GitHub Action).
//
// Aufruf:
//   node token-holen.mjs "/Pfad/zu/client_secret_….json"
//
// Die JSON-Datei ist die heruntergeladene OAuth-Client-Datei (Typ „Desktop-App“).
// Das Skript öffnet einen kurzen lokalen Server auf 127.0.0.1, gibt einen
// Anmelde-Link aus und zeigt nach der Anmeldung das Refresh-Token an.
// Es speichert nichts und sendet nichts außer an Google.

import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';

const file = process.argv[2];
if (!file) {
  console.error('Bitte den Pfad zur heruntergeladenen client_secret_….json angeben.');
  process.exit(1);
}
const json = JSON.parse(await readFile(file, 'utf8'));
const client = json.installed || json.web;
if (!client?.client_id || !client?.client_secret) {
  console.error('In der Datei fehlen client_id/client_secret. Ist es die OAuth-Client-Datei?');
  process.exit(1);
}
if (!json.installed) {
  console.warn('Hinweis: Das ist kein Client vom Typ „Desktop-App“. Falls die Anmeldung mit ' +
    '„redirect_uri_mismatch“ scheitert, bitte einen Desktop-App-Client anlegen.');
}

const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = randomBytes(16).toString('hex');

const server = createServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const redirectUri = `http://127.0.0.1:${server.address().port}`;

const authUrl = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
  client_id: client.client_id,
  redirect_uri: redirectUri,
  response_type: 'code',
  scope: SCOPE,
  access_type: 'offline',
  prompt: 'consent',
  code_challenge: challenge,
  code_challenge_method: 'S256',
  state,
});

console.log('\n1. Diesen Link im Browser öffnen und mit dem Google-Konto anmelden,');
console.log('   das Zugriff auf die Search-Console-Property hat:\n');
console.log(authUrl + '\n');
console.log('2. Warte auf die Anmeldung …');

server.on('request', async (req, res) => {
  const params = new URL(req.url, redirectUri).searchParams;
  if (!params.has('code') && !params.has('error')) {
    res.writeHead(404).end();
    return;
  }
  const done = (msg) => {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(msg);
    server.close();
  };
  if (params.get('error')) {
    done('Anmeldung abgebrochen. Dieses Fenster kann geschlossen werden.');
    console.error(`\nGoogle meldet: ${params.get('error')}`);
    process.exitCode = 1;
    return;
  }
  if (params.get('state') !== state) {
    done('Ungültige Antwort. Bitte das Skript neu starten.');
    console.error('\nState stimmt nicht überein – abgebrochen.');
    process.exitCode = 1;
    return;
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: params.get('code'),
      client_id: client.client_id,
      client_secret: client.client_secret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifier,
    }),
  });
  const body = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !body.refresh_token) {
    done('Token konnte nicht abgeholt werden. Details stehen im Terminal.');
    console.error('\nFehler beim Abholen des Tokens:', JSON.stringify(body));
    process.exitCode = 1;
    return;
  }
  done('Fertig. Das Token steht im Terminal. Dieses Fenster kann geschlossen werden.');

  console.log('\n3. Diese drei Werte als Repository-Secrets in GitHub eintragen');
  console.log('   (Settings → Secrets and variables → Actions → Secrets):\n');
  console.log(`GSC_OAUTH_CLIENT_ID      = ${client.client_id}`);
  console.log(`GSC_OAUTH_CLIENT_SECRET  = ${client.client_secret}`);
  console.log(`GSC_OAUTH_REFRESH_TOKEN  = ${body.refresh_token}`);
  console.log('\nDas Refresh-Token ist ein Zugangsschlüssel: nirgends sonst speichern oder weitergeben.');
});
