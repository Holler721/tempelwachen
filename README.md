# Tempelwache

Verwaltungsseite der Tempelwachen des Jedi-Ordens: Strafregister, Regelwerk, Personenregister, Wachen-Register und Fortbildungen. Angebunden an den Jedi Hub (Einmal-Anmeldung und gemeinsame Konten).

## Starten

Voraussetzung: Node.js 18 oder neuer. Es werden keine zusätzlichen Pakete benötigt.

```
node server.js
```

Die Seite läuft danach auf http://localhost:3000 (anderer Port: `PORT=8080 node server.js`).

Zugangsdaten (wie auf den anderen Seiten, nichts wird in der Konsole ausgegeben):

| Konto | Benutzername | Passwort |
|---|---|---|
| Owner | `owner` | aus `owner.json` (gleich auf allen Seiten), oder `OWNER_PASSWORD` |
| Mace Windu | `Mace Windu` | Einmal-Passwort wie auf den anderen Seiten, muss bei der ersten Anmeldung geändert werden. Mit `UNTOUCHABLE_PASSWORD_MACE_WINDU` fest setzbar |

`owner.json` und `untouchable.json` sind aus dem Jedi Hub übernommen (nur Passwort-Hashes). Ändert sich dort etwas, die Dateien neu kopieren.

## Anbindung an den Jedi Hub

Protokoll: `SSO-ANBINDUNG.md` im Repository `jedi-hub`. Diese Seite hat die Kennung `tempelwache`.

### Einrichtung (z. B. auf Render)

1. **Diese Seite**, Environment-Variablen:
   - `HUB_SSO_SECRET`: genau dasselbe Geheimnis wie im Hub und auf den anderen Seiten (keine Leerzeichen, kein Zeilenumbruch am Ende)
   - `HUB_URL`: Adresse des Hubs, z. B. `https://mein-hub.onrender.com` (für „Zurück zum Hub“ und für Passwortänderungen)
   - `UPSTASH_REDIS_REST_URL` und `UPSTASH_REDIS_REST_TOKEN`: Dauerspeicher. Ohne ihn sind auf Render nach jedem Neustart alle Daten weg. Die Upstash-Datenbank kann mit den anderen Seiten geteilt werden (eigener Schlüssel `tempelwache:db`)
2. **Im Hub**: `TEMPELWACHE_URL` = Adresse dieser Seite, ohne `/` am Ende.
3. Im Hub unter Konten: Zugang „Tempelwache“ vergeben. Bestehende Konten dieser Seite: **„Konten von den Seiten übernehmen“**.

### Was der Hub hier auslöst

| Endpunkt | Zweck |
|---|---|
| `GET /api/sso?t=…` | Einmal-Anmeldung („Betreten“). Legt beim ersten Mal ein Hub-Konto als Anwärter an |
| `POST /api/hub/sync` | Hub schickt Name, Passwort-Hash, Passwortwechsel-Pflicht und Sperre. Lokale Konten (Owner, Mace Windu, selbst angelegte) werden nie überschrieben, der Hub bekommt dann „Konflikt“ |
| `POST /api/hub/export` | „Konten übernehmen“: die normalen lokalen Konten gehen an den Hub und werden ab dann als Hub-Konten geführt |
| `POST /api/hub/revoke` | Zugang entzogen: Konto wird sofort gesperrt, Sitzungen enden |
| `POST <HUB_URL>/api/site/passwd` | Ändert ein Hub-Konto hier sein Passwort, geht es zuerst an den Hub (ist der Hub nicht erreichbar, wird nichts geändert) |

Jedes Token ist signiert (HMAC-SHA256), nur für diese Seite, kurz gültig und nur einmal verwendbar.

### Hub-Konten auf dieser Seite

- Name und Passwort kommen vom Hub und lassen sich hier nicht ändern oder zurücksetzen. Löschen ist nur dem Owner möglich (das Konto wird hier entfernt, kommt aber wieder, solange der Hub-Zugang besteht; dauerhaft entziehen geht im Hub). Alle anderen können sie hier nur sperren.
- Die **Rechtestufe** vergibt diese Seite (Personal). Neue Hub-Konten starten als Anwärter. Der Hub überschreibt sie nie.
- Eine Sperre, die hier gesetzt wurde, bleibt auch bestehen, wenn der Hub den Zugang wieder gibt.
- Hub-Konten erscheinen automatisch im Wachen-Register.

### Hub meldet „Seite nicht erreichbar oder HUB_SSO_SECRET passt nicht“

1. Seite schläft (Render, kostenloser Plan): Adresse einmal im Browser öffnen und warten, dann „Mit Seiten abgleichen“ im Hub.
2. `HUB_SSO_SECRET` ist hier und im Hub nicht Zeichen für Zeichen gleich.
3. `TEMPELWACHE_URL` im Hub ist falsch (kein Pfad, kein `/` am Ende).
4. Alte Version der Seite ohne Hub-Endpunkte (die antwortet mit 401). Schnelltest: `curl -X POST <Seiten-Adresse>/api/hub/export` muss **400** liefern, nicht 401 oder 404.

## Reiter

| Bereich | Reiter |
|---|---|
| Allgemein | Start (Kennzahlen, neueste Akten, Fahndungsliste, Ankündigungen) |
| Tempelwache | Strafregister, Regelwerk der Jedi, Personenregister, Wachen-Register, Fortbildungen |
| Verwaltung | Personal (Konten + Protokoll), Einstellungen |

## Wachen-Register und Fortbildungen

- Das Wachen-Register füllt sich automatisch aus dem Personal: Jedes Konto der Stufen 1–4 und Tempelwachen Leitung bekommt einen Eintrag mit TW-Nummer. Ordens Leitung, Owner und Mace Windu stehen nicht im Register und haben keine TW-Nummer (wer zur Ordens Leitung befördert wird, verliert seinen Eintrag; bei Herabstufung bekommt er einen neuen). Name und Rang folgen dem Konto (Stufe ändern = Rang ändert sich), Sperren setzt den Status auf „Suspendiert“, Konto löschen auf „Außer Dienst“ (der Eintrag und die Fortbildungshistorie bleiben). Owner und Mace Windu stehen nicht im Register.
- Zusätzlich können Wachen ohne Konto von Hand eingetragen werden.
- Fortbildungen lassen sich im Wachen-Eintrag („+ Fortbildung hinzufügen“) oder in der Fortbildung („+ Wache hinzufügen“) zuordnen und mit Datum als erledigt markieren. Die Tabellen zeigen „x/y erledigt“. Zuordnen und Abhaken dürfen ab Stufe 4 (Hohe Kammer).

## TW-Nummer und Kontonamen

- Jede Wache hat eine **TW-Nummer** (z. B. `TW-0042`), eindeutig. Neue Einträge bekommen automatisch die nächste freie Nummer; ab Stufe 4 ist sie im Wachen-Register änderbar. Sie steht überall vorn (Wachen-Register, Fortbildungen, Personal).
- Die **echten Kontonamen** (Benutzername und Anzeigename) sehen nur die Tempelwachen Leitung und der Owner. Hohe Kammer, Ordens Leitung und Mace Windu sehen nur TW-Nummern. Für alle anderen ersetzt der Server den Namen in jeder Antwort durch die TW-Nummer, auch im Protokoll und in älteren Einträgen. Die eigene Anmeldung und das eigene Profil zeigen weiterhin den eigenen Namen.
- Die Grenze steht als `NAME_LEVELS` in `server.js`.

## Rechtestufen

| Stufe | Darf |
|---|---|
| 1 Anwärter | lesen |
| 2 Tempelwache | Akten und Personen anlegen und bearbeiten |
| 3 Erfahrene Tempelwache | wie Tempelwache, keine zusätzlichen Rechte |
| 4 Hohe Kammer | + Wachen, Fortbildungen, Ankündigungen und Regelwerk verwalten, Einträge löschen, Personal und Protokoll (nur mit TW-Nummern, ohne Kontonamen) |
| 5 Ordens Leitung | kann alles, auch die Seiteneinstellungen (sieht keine Kontonamen, hat selbst keine TW-Nummer) |
| 6 Tempelwachen Leitung | kann alles, steht über der Ordens Leitung, sieht die echten Kontonamen |
| Owner | über der Tempelwachen Leitung; nicht einstellbar, Konto nicht löschbar oder sperrbar |
| Mace Windu | über dem Owner, nicht einstellbar, **unantastbar** (kann von niemandem geändert, gesperrt oder gelöscht werden) |

Im Personal-Reiter lassen sich nur die Stufen 1–6 vergeben, und nur unterhalb der eigenen Stufe (die Tempelwachen Leitung kann also bis Ordens Leitung ernennen, der Owner auch die Tempelwachen Leitung; die Ordens Leitung kann bis Hohe Kammer ernennen). Das Wachen-Register führt die Stufen 1–4 und die Tempelwachen Leitung. Neue lokale Konten und vom Admin gesetzte Passwörter sind Startpasswörter: Die Person wählt beim ersten Login ein eigenes.

Die Seite startet leer: außer Owner und Mace Windu gibt es keine vorgefertigten Konten oder Daten.

## Daten

Alle Daten liegen in `data/db.json` (und, falls eingerichtet, zusätzlich in Upstash). Sichern = Datei kopieren. Die Schriftart wird von Google Fonts geladen, ohne Internet greift eine Standardschrift.
