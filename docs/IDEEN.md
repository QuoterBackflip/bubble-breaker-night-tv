# Night-TV · Ideen & To-do

Arbeitsweise: Code ändern und Ideen sammeln – eine neue APK nur auf ausdrücklichen Auftrag
(GitHub → Actions → CI → „Run workflow“, `build_apk = true`).

## Umgesetzt (noch nicht in einer APK)

- Sendung: Umschalter Player / Sendeliste (Liste über die ganze Höhe)
- Archive-Suche: parallel, schneller, mit Zeitlimit
- Live: Zuschauer-Abstimmung über Twitch- und Kick-Chat (nur lesen)
- Begrüßungs-Bot: neuester Zuschauer im Bild, höchstens alle 5 Minuten
- Themenblöcke zu je 3 Videos; Themenwahl im Chat in den letzten 10 Minuten des letzten Videos eines Blocks
- „Gleich im Programm“ in der letzten Minute
- `!wunsch Thema` → Wunschliste → automatische Suche → Prüfen (★) → nach Freigabe sofort in die Sendeliste, läuft als Nächstes
- `!top` / `!flop` nach jedem Clip → Beliebtheit pro Video und Thema; beliebte laufen öfter, Hinweis „rausnehmen?“ bei schlechten
- Thema pro Video im Tab „Prüfen“ einstellbar (Suchbegriff wird automatisch zum Thema)
- Automatische Themen (18 Themen, TopicTagger) und Videoart-Vorschlag
- Freigabe pro Plattform: Videos dürfen nur Kick, nur Twitch oder beide; gesendet wird nur, was für alle aktiven Ziele freigegeben ist
- Schnellprüfung: ein Kandidat pro Bildschirm, Freigeben (Kick / Kick + Twitch), Ablehnen, Später
- Nachtmodus: Wünsche nachts als „kommt morgen“ ankündigen
- Auto-Freigabe sicherer Quellen, nur Kick, abschaltbar

## To-do

- [x] Streamtitel automatisch (Kick + Twitch) – je eine Developer-App nötig
- [x] Neue Struktur: Manager-Tab, Einstellungen hinter Zahnrad, Ziele live einzeln pausierbar, Info-Knöpfe
- [ ] Follows / Abos: Dank im Bild (braucht dieselbe Anmeldung; Kick unsicher)
- [ ] Wunsch-Bonus: Kriterien noch offen (nicht unbedingt Follower)
- [x] Warteschleife statt Abbruch, wenn mehrere Clips hintereinander scheitern
- [x] Endlose Neuverbindung bei Netz- oder Server-Abbruch; Protokoll wird gespeichert
- [ ] Videos beim Aufnehmen in die Sendeliste kurz testen (startet es am Handy?)
- [ ] Qualitätsfilter in der Suche (Länge, Auflösung, Beliebtheit)
- [ ] Lieblingssammlungen merken und bevorzugt durchsuchen
- [ ] Chat-Befehle `!was` / `!thema` (Infos zum laufenden Video im Bild)
- [ ] KI-Moderationssprüche zwischen den Clips (später)
- [ ] Live-Tab: Anzahl Videos je Ziel anzeigen (Kick / Kick + Twitch) – Luxus, niedrige Priorität
