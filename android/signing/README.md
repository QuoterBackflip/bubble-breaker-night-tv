# Signaturschlüssel für Debug-APKs aus der CI

`nighttv-ci.p12` ist ein mit AES-256 verschlüsselter Schlüsselspeicher (PKCS12). Die CI signiert damit jede
Debug-APK, sodass Android neue Builds als **Update** installiert und die App-Daten (Bibliothek, Sendeliste,
Einstellungen) erhalten bleiben.

- Passwort: GitHub-Secret `NIGHTTV_KEYSTORE_PASSWORD` (Settings → Secrets and variables → Actions).
- Fingerabdruck (SHA-256): `CF:34:95:20:07:AB:5A:20:79:76:F9:53:34:FC:89:6B:39:B4:ED:E0:31:78:4A:6C:66:72:DD:BD:54:55:84:2A`
- Fehlt das Secret, baut die CI weiter, signiert aber mit einem wechselnden Schlüssel (Warnung im Lauf).
- Wird der Schlüssel ersetzt, muss die App einmal deinstalliert werden – vorher in der App unter
  „Status → Sicherung → Exportieren“ die Bibliothek sichern.
