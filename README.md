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

## Wachen-Register und Fortbildungen

- Das Wachen-Register füllt sich automatisch aus dem Personal: Jedes Konto der Stufen 1–5 bekommt einen Eintrag. Name und Rang folgen dem Konto (Stufe ändern = Rang ändert sich), Sperren setzt den Status auf „Suspendiert“, Konto löschen auf „Außer Dienst“ (der Eintrag und die Fortbildungshistorie bleiben). Owner und Mace Windu stehen nicht im Register.
- Zusätzlich können Wachen ohne Konto von Hand eingetragen werden.
- Fortbildungen lassen sich im Wachen-Eintrag („+ Fortbildung hinzufügen“) oder in der Fortbildung („+ Wache hinzufügen“) zuordnen und mit Datum als erledigt markieren. Die Tabellen zeigen „x/y erledigt“. Zuordnen und Abhaken dürfen ab Stufe 3.

## Rechtestufen

| Stufe | Darf |
|---|---|
| 1 Anwärter | lesen |
| 2 Tempelwache | Akten und Personen anlegen und bearbeiten |
| 3 Erfahrene Tempelwache | + Wachen, Fortbildungen, Ankündigungen verwalten |
| 4 Hohe Kammer | + Regelwerk bearbeiten, Einträge löschen |
| 5 Tempelwachen Leitung | + Personal und Protokoll |
| Owner | + Seiteneinstellungen; nicht einstellbar, Konto nicht löschbar oder sperrbar |
| Mace Windu | über dem Owner, nicht einstellbar, **unantastbar** (kann von niemandem geändert, gesperrt oder gelöscht werden) |

Im Personal-Reiter lassen sich nur die Stufen 1–5 vergeben, und nur unterhalb der eigenen Stufe.

Die Seite startet leer: außer dem Owner- und dem Mace-Windu-Konto gibt es keine vorgefertigten Daten.
Beim ersten Start werden beide Konten angelegt (`owner` und `mace.windu`), die Passwörter stehen in der Konsole.
Eigene Startpasswörter: `OWNER_PASSWORD=... MACE_PASSWORD=... node server.js`.
