# Tempelwache

Verwaltungsseite der Tempelwachen des Jedi-Ordens: Strafregister, Regelwerk, Personenregister, Wachen-Register und Fortbildungen.

## Starten

Voraussetzung: Node.js 18 oder neuer. Es werden keine zusätzlichen Pakete benötigt.

```
node server.js
```

Die Seite läuft danach auf http://localhost:3000 (anderer Port: `PORT=8080 node server.js`).

Beim ersten Start wird das Owner-Konto angelegt. Benutzername `owner`, das Passwort steht in der Konsole.
Eigenes Startpasswort: `OWNER_PASSWORD=meinPasswort node server.js` (nur beim allerersten Start).
Das Passwort bitte unter **Einstellungen** ändern.

Alle Daten liegen in `data/db.json` (sichern = Datei kopieren).

## Reiter

| Bereich | Reiter |
|---|---|
| Allgemein | Start (Kennzahlen, neueste Akten, Fahndungsliste, Ankündigungen) |
| Tempelwache | Strafregister, Regelwerk der Jedi, Personenregister, Wachen-Register, Fortbildungen |
| Verwaltung | Personal (Konten + Protokoll), Einstellungen |

## Rechtestufen

| Stufe | Darf |
|---|---|
| 1 Anwärter | lesen |
| 2 Tempelwache | Akten und Personen anlegen und bearbeiten |
| 3 Wachen-Offizier | + Wachen, Fortbildungen, Ankündigungen verwalten |
| 4 Kommandant | + Regelwerk, Löschen, Personal, Protokoll |
| 5 Owner | + Seiteneinstellungen; Konto nicht löschbar oder sperrbar |

Die Seite startet leer: außer dem Owner-Konto gibt es keine vorgefertigten Daten.
