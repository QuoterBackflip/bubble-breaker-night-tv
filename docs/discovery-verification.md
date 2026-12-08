# Live-Prüfung neuer Videoquellen · 2. November 2026

## Breite Chaos-Discovery: Suchausbeute und Limits · 2. November 2026

### Korrektur gegen festlaufende Treffer und OR-Suchketten · 2. November 2026

Codeprüfung ergab einen globalen UI-Verlauf, der in neuen Chaos-Sitzungen auch frühere, nie übernommene Treffer als Dubletten übersprang. Da die Suchindexe bei Wiederholungen oft dieselben ersten Ergebnisse liefern, erreichten diese Läufe spätere Ergebnisseiten nicht sinnvoll. Jetzt dedupliziert Chaos bekannte/verwarfene IDs anhand des serverseitigen Katalogs und Wiederholungen nur innerhalb desselben Suchlaufs. Ein verworfener Datensatz bleibt dabei serverseitig ausdrücklich gesperrt und wird nicht reaktiviert.

Die Suchplanung verwendet jetzt einzelne Begriffe statt OR-Ketten, verteilt Videoarten über alle ausgewählten Quellen, ruft bei dünner Ausbeute eine zweite Ergebnisseite ab und erhält das gewählte Datumsfenster. Internet Archive und CCC senden die 30-Tage-Spanne nicht mehr in die öffentliche Suche: Die Antwort wird zuerst gezählt und danach nach Plattform-Veröffentlichungsdatum gefiltert, damit ältere Treffer im Funnel sichtbar werden. Die UI bietet bei null neuen Kandidaten eine sichtbare Schaltfläche **„Alle Uploads durchsuchen“**. Sie stellt das Auswahlfeld erst nach ausdrücklichem Klick auf „Alle Uploads“; es gibt keinen stillen Datums-Fallback.

Das Suchprotokoll weist je Suchbegriff und Quelle Rohantworten, Datumsausschlüsse, unbekannte und außerhalb 20–150 Minuten liegende Laufzeiten, Format-/URL-Probleme, fehlende Lizenzsignale, Safety-Ausschlüsse, Dubletten, prüfbare Kandidaten und neu übernommene Kandidaten aus.

**Neue Live-API-Zahlen in dieser Arbeitsrunde:** keine. Je ein begrenzter direkter Lauf für Commons, Internet Archive, CCC und NASA scheiterte in der Shell bereits vor HTTP mit `TypeError: fetch failed` / `getaddrinfo ENOTFOUND`; es gab somit 0 API-Antworten und keine Quelle lieferte in diesem Versuch eine auswertbare Antwort. Auch ein direkter Browserzugriff auf den gespeicherten Chaos-Laufverlauf kam in dieser Sitzung nicht zustande. Das ist kein Beleg für API-Ausfälle oder null Quellenkandidaten. Die letzte dokumentierte echte Probe bleibt die obenstehende kleine Stichprobe: 5 Commons-Rohfunde (beide gezeigten Beispiele zu kurz und älter als 30 Tage), 1 IA-Fund im 30-Tage-Fenster (4.749 s), 3 CCC-Rohfunde, davon in jener Probe keiner aktuell (Veröffentlichungen 2018–2022), und 1 NASA-Recherchefund ohne Upload-Datum/Laufzeit. Ein neuer echter Lauf mit dem korrigierten Code muss noch folgen, bevor neue Kandidaten-Ausbeute bestätigt werden kann.

Änderungen betreffen nur Discovery-Abfrageplanung, Discovery-Diagnosen, deren Dokumentation und Adapter-Paginierung. Rights-, Inhalts-, Freigabe- und Sendelisten-Gates sowie Broadcast-/Shuffle-Code und Katalogbestände wurden nicht geändert. Kein Video wurde heruntergeladen; kein öffentlicher Stream gestartet.

Die Nutzer-Rückmeldung zur zu engen Chaos-Suche führte zur Ablösung der 42 festen Themen und der titel-/beschreibungs-/kategorienbasierten Themenpflicht. „Überrasch mich“ nutzt breite Videoarten und mehrsprachige Synonyme. Ein Themenfeld und eine einzelne Videoart sind optional. Stufenfolge: (0) Themenfeld plus Videoarten, sofern ein Feld angegeben ist; (1) gewählte Videoarten mit Sprachvarianten; (2) allgemeine Video-/Film-/Aufzeichnungsbegriffe. Stufe 2 wird je Adapter übersprungen, sobald eine frühere Stufe mindestens fünf Treffer nach den Filtern erbracht hat. Das lokale Protokoll zeichnet pro Stufe Adapter-/Videoarttreffer, Treffer nach Datumsfilter, technisch vorgeprüfte Treffer, Kandidatenübernahmen, Dubletten, Rechte-/Laufzeit-/Inhaltsausschlüsse, Diversitätslimits, übersprungene Stufen und Fehler auf. Jeder ausgewählte Adapter wird vor Erreichen des Ziels von 50 Kandidaten mindestens einmal abgefragt.

### Live-Stichprobe

Am 2. November 2026 wurden echte Adapterabfragen mit kleinen Obergrenzen ausgeführt. Die Ergebnisse belegen Funktion und Grenzen der Suchindizes; es wurde kein Kandidat automatisch freigegeben oder ein Stream gestartet.

| Adapter | Live-Abfrage und Ergebnis | Datum / Einordnung |
|---|---|---|
| Wikimedia Commons | `documentary`, Limit 5: **5 Treffer**. Beispiel: „Popo Carnaval, les coulisses de l’héritage.webm“ (251 s, Upload 2026-04-30); „The Master Carver and a Message - A Documentary By Green Wilfred Somoni.webm“ (444 s, Upload 2024-04-30). | Upload-/Dateiversionszeit. Beide Beispiele liegen außerhalb der 30-Tage-Vorgabe und zusätzlich unter 20 Minuten. |
| Internet Archive | `documentary`, Limit 3, `publicdate` 2026-10-03–2026-11-02: **1 Treffer**, „The Troubles (1972)“, 4.749 s, `publicdate` 2026-11-02. | Plattform-Veröffentlichung/Upload liegt im 30-Tage-Fenster; Werkjahr 1972 wird davon getrennt geführt. |
| NASA | `documentary OR film`, Limit 3: **1 Recherchetreffer**, „Looking to Power Surface Exploration on the Moon on This Week @NASA – June 24, 2022“. | Laufzeit und Upload-Datum fehlen; Standardfilter behandelt ihn nicht als aktuell. Discovery-only, keine Übernahme. |
| CCC media.ccc.de | `documentary OR lecture`, Limit 3: **3 Treffer**, Laufzeiten 2.497–3.400 s, Veröffentlichungen 2018–2022. | `release_date` ist das öffentliche Veröffentlichungsdatum, nicht Veranstaltungsdatum. Alle drei liegen außerhalb des 30-Tage-Fensters. Lizenz nicht über die API belegt. |

Zusatzprobe zur Suchsyntax: Die Wortgruppe `documentary OR film OR report` gab bei Commons und Internet Archive jeweils null Treffer zurück, während Einzelwortsuche nach `documentary` Treffer lieferte. OR wird daher in dieser Implementierung als Suchabfrage genutzt, aber die tatsächliche Ausbeute wird pro Quelle und Stufe gemessen; ein Ergebnisversprechen ist damit nicht verbunden. Es wurde keine automatische Titelrelevanzpflicht wieder eingeführt. Die UI-Datumsfilter, 20–150-Minuten-Zielspanne, Dedup, Cluster-/Regionslimits, individuelles Rechte-Gating, NASA-Sperre und vorhandene 5-Mbit/s-Grenzen bleiben erhalten.

Grenze: Die Live-Stichprobe ist klein und Momentaufnahme. Metadaten und API-Sortierung können variieren; sie ersetzen keine vollständige Inhalts-, Lizenz- oder Plattformrechteprüfung. Es wurden keine Videos heruntergeladen und kein öffentlicher Stream gestartet.

## CCC media.ccc.de · individueller Rechteprüfworkflow

Die öffentliche CCC-API-Suche `https://api.media.ccc.de/public/events/search?q=climate&page=1` antwortete mit HTTP 200 und lieferte reale Events samt Detail-API, MP4-Datei, Dauer und `release_date`. `release_date` wird als öffentliches Veröffentlichungsdatum verwendet, nicht das Event-/Aufnahmedatum oder der Recording-`updated_at`-Wert. Der 30-Tage-Filter kann daher reale neue Veröffentlichungen finden.

Konkreter jüngster Live-Treffer: **„Verleihung Weizenbaum-Studienpreise“**, Event-ID `8a1cae78-41c3-5c04-969c-023c4c3f2490`. `release_date` **2026-11-01T00:00:00+01:00**, Eventdatum **2026-10-31T15:45:00+01:00**, API-Dauer **4.282 s**. Die direkte HTTPS-Datei `https://cdn.media.ccc.de/events/fiffkon/2026/h264-hd/fiffkon26-76-deu-Verleihung_Weizenbaum-Studienpreise_hd.mp4` antwortete auf HEAD mit HTTP 200, `video/mp4`, `Accept-Ranges: bytes`, 628.252.774 Byte. `ffprobe` bestätigte MP4, H.264-Video, AAC-Audio und **4.282,513 s (71m 22,513s)**.

Die offizielle [CCC-Lizenzhinweisseite](https://media.ccc.de/about.html) sagt, dass die Lizenz im konkreten Video oder dessen Metadaten angezeigt wird; fehlt sie dort, sollen Nutzer die Veranstalter fragen. Die öffentliche API liefert selbst kein strukturiertes Lizenzfeld. Die Lizenz für den Weizenbaum-Treffer wurde in diesem Lauf nicht geprüft. Der Adapter kennzeichnet CCC als **individuellen Prüfworkflow**, nicht als frei nutzbare Quelle: Jeder Fund bleibt bis zum konkreten Lizenznachweis, vollständiger Bild-/Tonprüfung und dokumentierter Klärung von Musik-, Personen-, Dritt-, Twitch- und Kick-Rechten gesperrt. Das kann Fremdmaterial oder Drittrechte nicht automatisch erkennen.

Der Adapter begrenzt die Suche auf zehn Eventdetails pro Start, wartet 250 ms zwischen Detailabfragen und nutzt zusätzlich den bestehenden lokalen Suchstart-Limiter. Er setzt Quellen-ID und Medien-URL als Deduplizierungsschlüssel ein. Fehlendes `release_date` zählt nicht als aktueller Upload.

## NASA Image and Video Library · integriert als Discovery-only

Die offizielle Suche `https://images-api.nasa.gov/search?q=Planetary%20Defenders%20Full%20Documentary&media_type=video&page_size=1` antwortete mit HTTP 200 und dem Treffer **“Planetary Defenders (NASA+ Original)”**, NASA-ID `Planetary Defenders Full Documentary`. Die Asset-API lieferte den direkten MP4-Dateilink. Die HTTPS-Datei `https://images-assets.nasa.gov/video/Planetary%20Defenders%20Full%20Documentary/Planetary%20Defenders%20Full%20Documentary~large.mp4` antwortete auf HEAD mit HTTP 200, `video/mp4`, 2,864,874,742 Byte und Byte-Range-Unterstützung.

`ffprobe` meldete für genau diese Datei: MP4/MOV-Container, H.264-Video, AAC-Audio, Laufzeit **4,502.677 Sekunden (75m 2.677s)**. Ein weiterer Suchtreffer, “OUR ALIEN EARTH: The Undersea Volcanoes of Santorini, Greece”, wurde ebenfalls vom API-Suchlauf zurückgegeben; seine Laufzeit wurde nicht geprüft.

NASA `date_created` für den geprüften Langfilm ist `2025-04-16T00:00:00Z`; das ist kein belegtes Upload-Datum. Der Asset-Server meldete `Last-Modified: Wed, 16 Apr 2025 21:26:22 GMT`; auch dieser Dateiänderungszeitpunkt wird nicht als Upload-Datum ausgegeben. Der 30-Tage-Standardfilter blendet NASA-Ergebnisse deshalb aus; „Alle Uploads“ zeigt sie mit dem klaren Hinweis „Upload-Datum unbekannt“.

**Grenze:** Der konkrete Langfilm belegt einen echten 20–150-Minuten-Treffer mit direktem HTTPS und H.264/AAC. NASA-Suche und Asset-Manifest liefern aber keine Laufzeit für jeden Treffer; die Rechte und eingebetteten Drittrechte sind pro Asset zu prüfen. NASA ist daher nur ein funktionaler Discovery-Adapter. Die Anwendung sperrt seine Treffer serverseitig gegen Kandidatenübernahme und Broadcast; keine automatische oder Twitch-/Kick-Freigabe.

**NASA-Rechtehinweise konkret geprüft:** Die offizielle [Medienrichtlinie](https://www.nasa.gov/nasa-brand-center/images-and-media/) sagt, dass NASA-Material im Allgemeinen in den USA nicht urheberrechtlich geschützt ist, schränkt dies aber durch gekennzeichnetes Drittmaterial, Persönlichkeitsrechte identifizierbarer Personen und das Verbot einer NASA-Empfehlungsanmutung ein. Die titelbezogene [Planetary Defenders-Seite der NASA](https://science.nasa.gov/science-research/planetary-science/planetary-defense/planetary-defenders/) nennt NASA+, YouTube und einen Download als Bezugswege. Sie enthält keinen ausdrücklichen CC0-/CC-BY-Nachweis und keine pauschale Twitch-/Kick-Weiterlizenz. Die Verfügbarkeit eines Downloads ist daher kein hinreichender Weiterverbreitungsnachweis; Titel und Drittrechte bleiben ungeklärt, und NASA bleibt serverseitig gesperrt.

## Library of Congress · nicht aktiviert

Der dokumentierte öffentliche JSON-Endpunkt `https://www.loc.gov/film-and-videos/?q=event%20video&fo=json&c=5` antwortete beim Live-Test mit HTTP 403 (Cloudflare-Challenge). Die offizielle API-Dokumentation nennt JSON- und A/V-Streaming-Services, aber in dieser Umgebung konnten keine Live-Treffer oder Dateien verifiziert werden. Daher kein Adapter.

## Europeana · nicht aktiviert

Der offizielle Sucheinstieg antwortete auf die Probe ohne registrierten Schlüssel mit HTTP 400; die Fehlermeldung zeigt, dass die API-Anfrage einen API-Key und korrekt typisierte Parameter braucht. Europeana verlangt derzeit eine Anmeldung zur Schlüsselregistrierung. Kein Schlüssel stand für diesen Lauf bereit, deshalb kein erfolgreicher Live-Suchtest und kein Adapter.

## Adapterumfang

- **4 funktionale Suchadapter:** Wikimedia Commons, Internet Archive, NASA und CCC media.ccc.de.
- **3 Adapter für den individuellen Kandidaten-/Rechteprüfworkflow:** Wikimedia Commons, Internet Archive und CCC. CCC-Lizenzen stehen nicht in den Suchmetadaten und müssen für jeden Treffer separat belegt werden. Keiner gibt Treffer automatisch frei.
- **1 Discovery-only Adapter:** NASA. Suchtreffer und Quelllinks sind sichtbar, aber Übernahme, Freigabe und Ausstrahlung sind gesperrt.
- Keine öffentlichen Streams gestartet. Keine Videos heruntergeladen.


## Begrenzter Live-Discovery-Lauf · 2. November 2026

Der Lauf verwendete den Modus **Neuer Content für Night-TV**: Uploadalter war kein Filter; bekannte IDs aus dem bestehenden Desktop-Katalog wurden ausgeschlossen. Suchbegriff: documentary. Die Adapter fanden **42 zuvor unbekannte, technisch passende** Datensätze mit 20–150 Minuten und abspielbarer HTTPS-MP4/WebM-Quelle: Commons 17 (25 Rohfunde, 1 API-Seite), Internet Archive 9 (20 Rohfunde, 2 Seiten), CCC 10 (48 Rohfunde, 2 Seiten) und PeerTube 6.

Davon wurden **20** in den vorhandenen Prüfbereich aufgenommen: 8 Commons, 4 Internet Archive, 4 CCC und 4 PeerTube. Alle sind weiterhin candidate im review-Bereich, redistribution=false, ohne gespeicherte Inhalts- oder Rechtefreigabe. Kein Video wurde heruntergeladen oder abgespielt. Acht der 20 haben kein verwertbares oder ein für die Nutzung ungeeignetes Lizenzsignal (4 IA, 4 CCC, 2 PeerTube); auch die übrigen 12 sind nicht freigegeben und erfordern vollständige Inhalts-, Urheber-/Drittrechte-, Musik- sowie Twitch-/Kick-Prüfungen. PeerTube-Lizenzdaten sind Uploader-Angaben und keine Rechtsgarantie.

| Quelle | Fund | Quell-ID | Laufzeit (Min.) | Lizenzmetadaten | Zustand |
|---|---|---|---:|---|---|
| Wikimedia Commons | [“ သတ်လိုက်ဖို့ကအလွယ်လေးပဲ။ လက်ညှိုးလေးတစ်ချက်ကွေးလိုက်ရုံပဲ။ ရှင်အောင်ထားဖို့ကတေ.webm](https://commons.wikimedia.org/wiki/File:%E2%80%9C_%E1%80%9E%E1%80%90%E1%80%BA%E1%80%9C%E1%80%AD%E1%80%AF%E1%80%80%E1%80%BA%E1%80%96%E1%80%AD%E1%80%AF%E1%80%B7%E1%80%80%E1%80%A1%E1%80%9C%E1%80%BD%E1%80%9A%E1%80%BA%E1%80%9C%E1%80%B1%E1%80%B8%E1%80%95%E1%80%B2%E1%81%8B_%E1%80%9C%E1%80%80%E1%80%BA%E1%80%8A%E1%80%BE%E1%80%AD%E1%80%AF%E1%80%B8%E1%80%9C%E1%80%B1%E1%80%B8%E1%80%90%E1%80%85%E1%80%BA%E1%80%81%E1%80%BB%E1%80%80%E1%80%BA%E1%80%80%E1%80%BD%E1%80%B1%E1%80%B8%E1%80%9C%E1%80%AD%E1%80%AF%E1%80%80%E1%80%BA%E1%80%9B%E1%80%AF%E1%80%B6%E1%80%95%E1%80%B2%E1%81%8B_%E1%80%9B%E1%80%BE%E1%80%84%E1%80%BA%E1%80%A1%E1%80%B1%E1%80%AC%E1%80%84%E1%80%BA%E1%80%91%E1%80%AC%E1%80%B8%E1%80%96%E1%80%AD%E1%80%AF%E1%80%B7%E1%80%80%E1%80%90%E1%80%B1.webm) | 179963987 | 24.0 | CC BY 3.0 | Gesperrt |
| Wikimedia Commons | [Owu - A Documentary of Ekpeye Masquerades.webm](https://commons.wikimedia.org/wiki/File:Owu_-_A_Documentary_of_Ekpeye_Masquerades.webm) | 162753683 | 21.1 | CC BY-SA 4.0 | Gesperrt |
| Wikimedia Commons | [WikiEmakumeOK DOnK ZINEBI65.webm](https://commons.wikimedia.org/wiki/File:WikiEmakumeOK_DOnK_ZINEBI65.webm) | 140877326 | 53.2 | CC BY-SA 4.0 | Gesperrt |
| Wikimedia Commons | [Tasnim Documentary - Naghz.webm](https://commons.wikimedia.org/wiki/File:Tasnim_Documentary_-_Naghz.webm) | 127509596 | 32.1 | CC BY 4.0 | Gesperrt |
| Wikimedia Commons | [Tasnim Documentary - New Era.webm](https://commons.wikimedia.org/wiki/File:Tasnim_Documentary_-_New_Era.webm) | 119015968 | 38.7 | CC BY 4.0 | Gesperrt |
| Wikimedia Commons | [Tasnim Documentary - Persian Resurgence.webm](https://commons.wikimedia.org/wiki/File:Tasnim_Documentary_-_Persian_Resurgence.webm) | 119012335 | 33.8 | CC BY 4.0 | Gesperrt |
| Wikimedia Commons | [BBS The Documentary, Episode 7.webm](https://commons.wikimedia.org/wiki/File:BBS_The_Documentary%2C_Episode_7.webm) | 93719300 | 21.6 | CC BY-SA 3.0 | Gesperrt |
| Wikimedia Commons | [BBS The Documentary, Episode 8.webm](https://commons.wikimedia.org/wiki/File:BBS_The_Documentary%2C_Episode_8.webm) | 93719297 | 20.8 | CC BY-SA 3.0 | Gesperrt |
| Internet Archive | [Jegada di Studiantenan di Aruba na Hulanda (1991) (RAW footage)](https://archive.org/details/ANA-DIG-BUVO-AVV-0131-7) | ANA-DIG-BUVO-AVV-0131-7 | 80.3 | https://creativecommons.org/licenses/by-nc-nd/4.0/ | Gesperrt |
| Internet Archive | [Remarks On Marx: A Night at the Opera](https://archive.org/details/remarks-on-marx) | remarks-on-marx | 34.0 | Keine maschinenlesbare Freigabe | Gesperrt |
| Internet Archive | [On Your Marx, Get Set, Go!](https://archive.org/details/on-your-marx-get-set-go) | on-your-marx-get-set-go | 27.6 | Keine maschinenlesbare Freigabe | Gesperrt |
| Internet Archive | [Hacker Documentary 1994 Unauthorized Access by Annaliza Savage](https://archive.org/details/Hacker_Documentary_1994_Unauthorized_Access_by_Annaliza_Savage) | Hacker_Documentary_1994_Unauthorized_Access_by_Annaliza_Savage | 38.1 | Keine maschinenlesbare Freigabe | Gesperrt |
| CCC media.ccc.de | ["Information. What are they looking at?" A documentary on privacy.](https://media.ccc.de/v/rc3-2021-chaoszone-262-information-what) | 74e709c9-242c-5cf2-a089-cf5c37fec226 | 43.3 | Lizenz im Video oder beim Veranstalter einzeln prüfen | Gesperrt |
| CCC media.ccc.de | ["Information. What are they looking at?"](https://media.ccc.de/v/pw17-103-information_what_are_they_looking_at) | 712cf77b-e7d5-4619-be29-4fbbffd5d7fd | 25.5 | Lizenz im Video oder beim Veranstalter einzeln prüfen | Gesperrt |
| CCC media.ccc.de | [All Creatures Welcome](https://media.ccc.de/v/35c3-9873-all_creatures_welcome) | 93c1500d-c639-4247-854e-6e51e167dbeb | 42.8 | Lizenz im Video oder beim Veranstalter einzeln prüfen | Gesperrt |
| CCC media.ccc.de | [GET LAMP](https://media.ccc.de/v/sigint10_3902_en_get_lamp) | import-36ca8c368633a8ffc5 | 115.0 | Lizenz im Video oder beim Veranstalter einzeln prüfen | Gesperrt |
| PeerTube | [elementary OS 8.1 is amazing, but still not for everyone](https://tilvids.com/videos/watch/8ab0cc14-a6a1-4ac9-a331-2a02bd4390b5) | pt:tilvids.com:8ab0cc14-a6a1-4ac9-a331-2a02bd4390b5 | 26.5 | CC BY-SA | Gesperrt |
| PeerTube | [ELEMENTARY OS 8 is catching up, but is it enough?](https://tilvids.com/videos/watch/64fb128f-0d89-4cd1-9245-265a600cb28a) | pt:tilvids.com:64fb128f-0d89-4cd1-9245-265a600cb28a | 23.0 | CC BY-SA | Gesperrt |
| PeerTube | [Remembering Chernobyl - A Roguegunners Productions Documentary](https://tilvids.com/videos/watch/5638e9d5-14db-44be-827a-4c35d742e6f3) | pt:tilvids.com:5638e9d5-14db-44be-827a-4c35d742e6f3 | 30.4 | Attribution - Non Commercial - Share Alike | Gesperrt |
| PeerTube | [elementary OS 7: is it enough for me to switch back?](https://tilvids.com/videos/watch/d523b23e-1260-4858-bed1-91320b0ecec0) | pt:tilvids.com:d523b23e-1260-4858-bed1-91320b0ecec0 | 20.8 | Unknown | Gesperrt |

PeerTube-Pilot: framatube.org, tilvids.com, peertube.tv; alle drei APIs waren erreichbar. Die Suche nutzte die offiziellen REST-API-Parameter für Laufzeit und Lizenzfilter und löste HTTPS-MP4-Links aus Videometadaten auf ([PeerTube REST API](https://docs.joinpeertube.org/api-rest-reference.html), [PeerTube-Suche](https://docs.joinpeertube.org/use/search)). Der PeerTube-Adapter lieferte in diesem Lauf 6 passende, neue Datensätze; nur 4 wurden für das 20er-Ziel übernommen.

**Bestandskontrolle:** Der Desktop-Katalog ging von 17 auf 37 Einträge; die 8 vorhandenen approved-Einträge blieben freigegeben, die 9 vorhandenen Kandidaten blieben bestehen. Die 20 neuen Einträge sind zusätzlich gesperrt. Shuffle, Playback, Broadcast und Audiopfad wurden nicht ausgelöst oder geändert.

### Breite Live-Discovery und NC-Ausschluss · 22. November 2026

Die fünf aktiven Adapter wurden live abgefragt. Commons lieferte drei neue, technisch abspielbare, aber nur 4–10 Minuten lange Videos (damit außerhalb des 20-Minuten-Ziels). Internet Archive lieferte neun neue technisch passende Langvideos; darunter **Fallen Angel - Behind the Scenes (2007)** (46:54) und **The Somme (M. A. Wetherell, 1927)** (108:04). Für acht war kein maschinenlesbarer Lizenzhinweis vorhanden; bei **Pre-Islamic Mecca** stand eine Public Domain Mark im Metadatum, die der Adapter nicht als sendefähiges Rechtssignal wertet. CCC lieferte neun neue Langvideos, darunter **Conference Recording und Streaming** (42:48), **Beyond Virtual and Augmented Reality** (33:45) und **Dissecting HDMI** (63:18); die öffentliche API liefert für diese Funde kein Lizenzfeld. Diese 18 IA-/CCC-Funde wurden über die echte lokale `/api/discover`- und Staging-Route als Kandidaten mit `status=candidate`, `redistribution=false` und `workflowArea=review` aufgenommen.

NASA lieferte drei neue Suchtreffer, aber ohne verlässlich belegte Laufzeit; sie bleiben Discovery-only und wurden nicht übernommen. PeerTube lieferte drei Treffer, alle bereits im lokalen Katalog; die CC BY-SA-Uploaderangaben der ersten beiden sind keine Rechtefreigabe. Die neuen Suchläufe erzeugten keinen Sendelisten- oder Broadcast-Eintrag.

Der bestehende Desktop-Katalog enthielt zwei ältere NC-Kandidaten (CC BY-NC-ND beim Internet-Archive-Treffer *Jegada di Studiantenan di Aruba na Hulanda* und CC BY-NC-SA beim PeerTube-Treffer *Remembering Chernobyl*). Sie wurden mit `discoveryDisposition=license-excluded` intern archiviert und bleiben zur Deduplizierung gespeichert, ohne in den sichtbaren Prüfbereich oder die Sendeliste zu gelangen. Danach enthält der Katalog **55 Einträge**, darunter **8 unveränderte Freigaben / Sendelistenmedien**, 36 gesperrte Prüfkandidaten und die beiden intern archivierten NC-Funde. Vorherige Katalogsicherungen liegen unter `../data/backups/catalog.pre-live-discovery-2026-11-22.json`.

Die Open Images API-Dokumentation beschreibt Such-Atom-Feeds und OAI-PMH-Metadaten, aber die dokumentierten OAI-PMH-Adressen unter `openimages.eu`, `openbeelden.nl` und dem EUscreen-Unterportal liefen im Live-Test jeweils in einen Timeout. Open Images ist deshalb weiterhin nicht als Adapter aktiviert. EUscreen selbst beschränkt seine Website-Nutzung auf persönliche, nichtkommerzielle Zwecke und untersagt systematische Datenbank-Wiederverwendung ohne vorherige schriftliche Zustimmung; es wird nicht automatisiert abgefragt. Kein öffentlicher Stream wurde gestartet.

### Fehlerbehebung des Surprise-me-Starts · 22. November 2026

Die Browseransicht zeigte, dass `app.js` wegen nicht ausgelieferter Browser-Abhängigkeiten nicht geladen wurde: `stream-logic.mjs` importiert `peertube.mjs` und `license-policy.mjs`; PeerTube importiert zusätzlich `safe-stream-filter.mjs`. Der lokale Server hatte keine Routen für diese drei Module. Außerdem überschrieben `.discovery-form { display: grid }` und andere Komponentenregeln das HTML-Attribut `hidden`, wodurch die gesamte alte Suchmaske trotz `hidden` sichtbar blieb. Die fehlenden Modulauslieferungen und die `hidden`-CSS-Regel wurden korrigiert. Ein Import von `rememberChaosBatch` fehlte ebenfalls in `app.js` und brach den Lauf nach dem ersten API-Ergebnis ab; der Import ist ergänzt. Abgeschlossene oder leere gespeicherte Läufe werden beim nächsten Öffnen zurückgesetzt, sodass der Startknopf sichtbar bleibt.

Der lokale Browserlauf startete nach diesen Korrekturen sichtbar. Ein echter Commons-Suchaufruf lieferte fünf Funde, die als gesperrte Kandidaten in die Prüfliste übernommen wurden: **BBS The Documentary, Episode 4/5/6** (CC BY-SA 3.0) sowie **Plzeň - documentary, part 1/2** (CC BY-SA 4.0). Diese Commons-Metadaten sind Lizenzsignale, keine abgeschlossene Rechteprüfung. Alle fünf Datensätze haben `status=candidate`, `workflowArea=review` und `redistribution=false`; keiner ging in die Sendeliste. Der Lauf wurde nach dem erfolgreichen Start und einem Quellaufruf pausiert, bevor die restlichen 23 Abfragen anliefen. Der Katalog enthält nun 60 Einträge: 41 im Prüfbereich, 8 in der Sendeliste und 11 im Archivbereich.
