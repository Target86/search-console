# Search-Console-Daten per GitHub Action

Eine GitHub Action, die einmal im Monat die Leistungsdaten einer Website aus der
**Google Search Console** holt und als CSV-Dateien in einen eigenen Branch
(`search-console-daten`) **des jeweiligen Projekt-Repos** legt. Die Daten bleiben so
beim Projekt. Der Branch enthält nur Daten, keinen Code, und löst kein Deployment aus.

- Kein Server, keine npm-Pakete, nur Node 24 auf dem GitHub-Runner
- Anmeldung per OAuth mit **Leserecht** (Scope `webmasters.readonly`), kann nichts ändern
- Nur abgeschlossene Kalendermonate, Standard: die letzten 3 (späte Korrekturen von Google
  kommen so mit), einmalig bis zu 16 Monate rückwirkend

## Schnellstart für ein neues Projekt

Voraussetzung: Ein OAuth-Client und ein Refresh-Token sind vorhanden
(sonst erst [Einmalige Einrichtung](#einmalige-einrichtung-google)).

1. [`beispiel/search-console.yml`](beispiel/search-console.yml) als
   `.github/workflows/search-console.yml` ins Projekt kopieren.
2. Im Projekt-Repo unter **Settings → Secrets and variables → Actions** eintragen:

   | Art | Name | Inhalt |
   |---|---|---|
   | Secret | `GSC_OAUTH_CLIENT_ID` | Client-ID |
   | Secret | `GSC_OAUTH_CLIENT_SECRET` | Clientschlüssel |
   | Secret | `GSC_OAUTH_REFRESH_TOKEN` | Refresh-Token |
   | Variable | `GSC_SITE_URL` | Property genau wie in der Search Console |

   `GSC_SITE_URL`: Domain-Property → `sc-domain:example.de`, URL-Präfix-Property → die
   URL mit Schrägstrich am Ende, z. B. `https://www.example.de/`. Bei falschem Wert bricht
   die Action ab und listet die Properties, die das Konto sehen kann.

   Mit der GitHub-CLI geht das auch im Terminal (Werte werden abgefragt, nicht angezeigt):

   ```bash
   gh secret set GSC_OAUTH_CLIENT_ID
   gh secret set GSC_OAUTH_CLIENT_SECRET
   gh secret set GSC_OAUTH_REFRESH_TOKEN
   gh variable set GSC_SITE_URL --body "sc-domain:example.de"
   ```

3. Workflow auf den Hauptbranch bringen, dann **Actions → „Search-Console-Daten abrufen“ →
   Run workflow** mit `months` = `16`. Danach läuft es monatlich von selbst (am 5.).

## Wessen Token? Zwei Fälle

Ein Refresh-Token ist **nicht auf eine Property beschränkt**: Es kann alle Properties
lesen, auf die das Google-Konto Zugriff hat. Wer in einem Repo Schreib- oder Adminrechte
hat, kann einen eigenen Workflow schreiben, der das Token benutzt. Daraus folgt:

**Fall 1 – Das Repo gehört dir, niemand sonst hat Schreibrechte.**
Du nimmst überall dasselbe eigene Token. Der Kunde fügt dich in seiner Search Console
unter *Einstellungen → Nutzer und Berechtigungen* mit deiner Google-Adresse hinzu;
Berechtigung **„Eingeschränkt“** genügt nach unserem Kenntnisstand für die Leistungsdaten.

**Fall 2 – Das Repo gehört dem Kunden oder andere haben Schreibrechte.**
Dann darf dein Token dort **nicht** liegen. Der Kunde (bzw. ihr gemeinsam an seinem
Rechner) erzeugt mit `token-holen.mjs` ein **eigenes** Token mit seinem Google-Konto und
trägt es als Secret ein. Dafür reicht dein OAuth-Client: Bei Clients vom Typ
„Desktop-App“ gilt der Clientschlüssel laut Google nicht als vertraulich; Zugriff gewährt
erst das Token. Ganz unabhängig wird der Kunde, wenn er die
[Einmalige Einrichtung](#einmalige-einrichtung-google) mit einem eigenen
Google-Cloud-Projekt durchläuft.

Wechselt ein Repo von Fall 1 zu Fall 2: Secret durch das Kunden-Token ersetzen. Zusätzlich
sollte dann dein altes Token widerrufen und neu erzeugt werden (siehe
[Zugriff widerrufen](#zugriff-widerrufen)), weil es vorher in diesem Repo lag; danach das
neue Token in deinen übrigen Repos eintragen.

## Einmalige Einrichtung (Google)

### 1. Google-Cloud-Projekt vorbereiten
1. <https://console.cloud.google.com/> → Projekt anlegen oder auswählen.
2. **APIs & Dienste → Bibliothek** → „Google Search Console API“ → **Aktivieren**.

### 2. OAuth-Zustimmungsbildschirm einrichten
Menü **Google Auth Platform** (in älteren Ansichten: „APIs & Dienste →
OAuth-Zustimmungsbildschirm“). Die Bezeichnungen können je nach Ansicht abweichen.
1. **Branding** – für den Produktionsmodus verlangt Google: App-Name, Support-E-Mail,
   Startseite, Link zur Datenschutzerklärung und autorisierte Domain (die eigene Website).
   Kein Logo hochladen – das löst nach unserem Kenntnisstand eine Prüfung durch Google aus.
2. **Zielgruppe**: Nutzertyp **Extern**.
3. **Veröffentlichungsstatus auf „In Produktion“** („App veröffentlichen“).
   Wichtig: Im Status „Testen“ läuft das Refresh-Token nach 7 Tagen ab, die Action bricht
   dann mit `invalid_grant` ab. Eine Überprüfung durch Google ist für die eigene Nutzung
   nach unserem Kenntnisstand nicht nötig; bei der Anmeldung erscheint dann der Hinweis
   „App nicht überprüft“.

### 3. OAuth-Client anlegen
1. **Clients → Client erstellen**, Anwendungstyp **Desktop-App**.
2. Die **JSON-Datei herunterladen** (`client_secret_….json`).

### 4. Refresh-Token erzeugen
Auf dem eigenen Rechner mit Node 24, im Ordner dieses Repos:

```bash
node token-holen.mjs "/Pfad/zu/client_secret_….json"
```

1. Den angezeigten Link im Browser öffnen.
2. Mit dem Google-Konto anmelden, das Zugriff auf die Property hat.
3. Bei „Google hat diese App nicht überprüft“: **Erweitert → Weiter zu „…“ (unsicher)** –
   es ist die eigene App.
4. Zugriff „Search-Console-Daten ansehen“ erlauben.
5. Das Terminal zeigt die drei Werte für die Secrets an.

Die JSON-Datei danach löschen oder sicher verwahren, nie in ein Repository legen.
Das Skript speichert nichts und spricht nur mit Google.

## Zugriff widerrufen
Unter <https://myaccount.google.com/permissions> die App entfernen. Danach schlagen alle
Abrufe mit diesem Token fehl, bis ein neues hinterlegt ist.

## Aufbau der Daten

```
search-console-daten (Branch)
├── letzter-abruf.json             Zeitpunkt, Property, Zeilenzahl je Datei
└── 2026-11/
    ├── suchanfragen.csv           query
    ├── seiten.csv                 page
    ├── suchanfragen-je-seite.csv  query, page
    ├── tage.csv                   date
    ├── laender.csv                country
    └── geraete.csv                device
```

Jede Datei hat zusätzlich die Spalten `clicks, impressions, ctr, position`. Nur Websuche
(`type: web`). Google lässt seltene, anonymisierte Suchanfragen aus den Dateien mit `query`
weg; deren Summen sind deshalb kleiner als in `tage.csv`. Das ist kein Fehler.

Daten lesen, ohne den Branch auszuchecken:

```bash
git fetch origin search-console-daten
git show origin/search-console-daten:letzter-abruf.json
git show origin/search-console-daten:2026-11/suchanfragen.csv
```

## Eingaben der Action

| Eingabe | Pflicht | Standard | Bedeutung |
|---|---|---|---|
| `site-url` | ja | – | Property wie in der Search Console |
| `client-id`, `client-secret`, `refresh-token` | ja | – | OAuth-Zugang, immer aus Secrets übergeben |
| `months` | nein | `3` | Anzahl abgeschlossener Monate, 1–16 |
| `data-branch` | nein | `search-console-daten` | Zielbranch für die Daten |

Der aufrufende Workflow braucht `permissions: contents: write`.

## Versionen

Projekte binden `@v1` ein. Änderungen, die bestehende Projekte nicht brechen, verschieben
den Tag `v1`; inkompatible Änderungen bekommen `v2`.
