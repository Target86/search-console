// Holt Leistungsdaten aus der Google Search Console und legt sie als CSV ab.
//
// Läuft in der GitHub Action dieses Repos (action.yml), ohne zusätzliche
// npm-Pakete (nur Node 24 eingebaut).
//
// Anmeldung: OAuth mit einem Google-Konto, das Zugriff auf die Property hat,
// nur Leserecht (Scope webmasters.readonly). Das Refresh-Token wird einmalig
// lokal mit token-holen.mjs erzeugt, siehe README.md.
//
// Umgebungsvariablen:
//   GSC_OAUTH_CLIENT_ID       OAuth-Client-ID (Secret)
//   GSC_OAUTH_CLIENT_SECRET   OAuth-Clientschlüssel (Secret)
//   GSC_OAUTH_REFRESH_TOKEN   Refresh-Token aus token-holen.mjs (Secret)
//   GSC_SITE_URL              Property wie in der Search Console, z. B.
//                             "sc-domain:example.de" oder "https://www.example.de/"
//   GSC_MONTHS                Anzahl abgeschlossener Monate, die (neu) geholt werden (Standard 3, max. 16)
//   GSC_OUT_DIR               Zielordner (Standard ./search-console-daten)

import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ROW_LIMIT = 25000; // Höchstwert pro Abfrage laut API-Dokumentation

// Datensätze pro Monat: Dateiname → Dimensionen
const DATASETS = {
  'suchanfragen.csv': ['query'],
  'seiten.csv': ['page'],
  'suchanfragen-je-seite.csv': ['query', 'page'],
  'tage.csv': ['date'],
  'laender.csv': ['country'],
  'geraete.csv': ['device'],
};

function fail(msg) {
  console.error(`Fehler: ${msg}`);
  process.exit(1);
}

function readConfig() {
  const auth = {
    client_id: process.env.GSC_OAUTH_CLIENT_ID,
    client_secret: process.env.GSC_OAUTH_CLIENT_SECRET,
    refresh_token: process.env.GSC_OAUTH_REFRESH_TOKEN,
  };
  const missing = Object.entries({
    GSC_OAUTH_CLIENT_ID: auth.client_id,
    GSC_OAUTH_CLIENT_SECRET: auth.client_secret,
    GSC_OAUTH_REFRESH_TOKEN: auth.refresh_token,
  })
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) fail(`Zugangsdaten fehlen (Repository-Secrets gesetzt?): ${missing.join(', ')}`);

  const siteUrl = (process.env.GSC_SITE_URL || '').trim();
  if (!siteUrl) fail('GSC_SITE_URL ist nicht gesetzt (Repository-Variable fehlt?).');

  const months = Math.min(16, Math.max(1, parseInt(process.env.GSC_MONTHS || '3', 10) || 3));
  const outDir = process.env.GSC_OUT_DIR || 'search-console-daten';
  return { auth, siteUrl, months, outDir };
}

async function getAccessToken(auth) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...auth, grant_type: 'refresh_token' }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const hint =
      body.error === 'invalid_grant'
        ? ' – Das Refresh-Token ist ungültig oder abgelaufen. Häufigster Grund: Die Google-App steht im ' +
          'Testmodus (Token gilt dann nur 7 Tage). App auf „In Produktion“ stellen und mit ' +
          'token-holen.mjs ein neues Token erzeugen.'
        : '';
    fail(`Anmeldung bei Google fehlgeschlagen (${res.status}): ${JSON.stringify(body)}${hint}`);
  }
  return body.access_token;
}

async function api(token, path, payload) {
  const res = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/${path}`, {
    method: payload ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) fail(`Search-Console-API ${path} (${res.status}): ${JSON.stringify(body)}`);
  return body;
}

// Abgeschlossene Kalendermonate, jüngster zuerst. Der laufende Monat fehlt bewusst,
// weil seine Daten noch unvollständig sind.
function completedMonths(count) {
  const result = [];
  const now = new Date();
  for (let i = 1; i <= count; i++) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    const iso = (d) => d.toISOString().slice(0, 10);
    result.push({ label: iso(first).slice(0, 7), start: iso(first), end: iso(last) });
  }
  return result;
}

async function queryAll(token, siteUrl, month, dimensions) {
  const rows = [];
  for (let startRow = 0; ; startRow += ROW_LIMIT) {
    const body = await api(token, `sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`, {
      startDate: month.start,
      endDate: month.end,
      dimensions,
      type: 'web',
      rowLimit: ROW_LIMIT,
      startRow,
    });
    const page = body.rows || [];
    rows.push(...page);
    if (page.length < ROW_LIMIT) break;
  }
  return rows;
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function toCsv(dimensions, rows) {
  const head = [...dimensions, 'clicks', 'impressions', 'ctr', 'position'];
  const lines = rows.map((r) =>
    [...r.keys, r.clicks, r.impressions, r.ctr.toFixed(4), r.position.toFixed(2)].map(csvCell).join(','),
  );
  return [head.join(','), ...lines].join('\n') + '\n';
}

async function main() {
  const { auth, siteUrl, months, outDir } = readConfig();
  const token = await getAccessToken(auth);

  // Zugriff prüfen: Gibt es die Property in diesem Google-Konto?
  const sites = (await api(token, 'sites')).siteEntry || [];
  const entry = sites.find((s) => s.siteUrl === siteUrl);
  if (!entry) {
    fail(
      `Kein Zugriff auf "${siteUrl}". ` +
        `Sichtbare Properties (Wert für GSC_SITE_URL daraus kopieren): ${sites.map((s) => s.siteUrl).join(', ') || 'keine'}`,
    );
  }
  console.log(`Property ${siteUrl} (Berechtigung: ${entry.permissionLevel})`);

  const summary = [];
  for (const month of completedMonths(months)) {
    const dir = join(outDir, month.label);
    await mkdir(dir, { recursive: true });
    for (const [file, dimensions] of Object.entries(DATASETS)) {
      const rows = await queryAll(token, siteUrl, month, dimensions);
      await writeFile(join(dir, file), toCsv(dimensions, rows));
      summary.push({ monat: month.label, datei: file, zeilen: rows.length });
      console.log(`${month.label} ${file}: ${rows.length} Zeilen${rows.length > 1000 ? ' (mehr als 1.000)' : ''}`);
    }
  }

  await writeFile(
    join(outDir, 'letzter-abruf.json'),
    JSON.stringify({ abgerufen: new Date().toISOString(), property: siteUrl, dateien: summary }, null, 2) + '\n',
  );
}

main().catch((err) => fail(err.stack || String(err)));
