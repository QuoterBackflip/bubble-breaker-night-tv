# Night-TV · Ideen & To-do

Arbeitsweise: Code ändern und Ideen sammeln – eine neue APK nur auf ausdrücklichen Auftrag
(GitHub → Actions → CI → „Run workflow“, `build_apk = true`).

## Umgesetzt (noch nicht in einer APK)

- Sendung: Umschalter Player / Sendeliste (Liste über die ganze Höhe)
- Archive-Suche: parallel, schneller, mit Zeitlimit
- Live: Zuschauer-Abstimmung über Twitch- und Kick-Chat (nur lesen)
- Begrüßungs-Bot: neuester Zuschauer im Bild, höchstens alle 5 Minuten
- Themenblöcke zu je 3 Videos; Themenwahl im Chat beim letzten Video eines Blocks
- „Gleich im Programm“ in der letzten Minute
- `!wunsch Thema` → Wunschliste → automatische Suche → Prüfen (★) → nach Freigabe sofort in die Sendeliste, läuft als Nächstes
- `!top` / `!flop` nach jedem Clip → Beliebtheit pro Video und Thema; beliebte laufen öfter, Hinweis „rausnehmen?“ bei schlechten
- Thema pro Video im Tab „Prüfen“ einstellbar (Suchbegriff wird automatisch zum Thema)

## To-do

- [ ] Streamtitel automatisch ans laufende Thema anpassen (braucht Anmeldung: Twitch-App/Kick-App anlegen)
- [ ] Follows / Abos: Dank im Bild (braucht dieselbe Anmeldung; Kick unsicher)
- [ ] Wunsch-Bonus: Kriterien noch offen (nicht unbedingt Follower)
- [ ] Warteschleife statt Abbruch, wenn mehrere Clips hintereinander scheitern
- [ ] Videos beim Aufnehmen in die Sendeliste kurz testen (startet es am Handy?)
- [ ] Qualitätsfilter in der Suche (Länge, Auflösung, Beliebtheit)
- [ ] Lieblingssammlungen merken und bevorzugt durchsuchen
- [ ] Chat-Befehle `!was` / `!thema` (Infos zum laufenden Video im Bild)
- [ ] KI-Moderationssprüche zwischen den Clips (später)
