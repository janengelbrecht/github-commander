# GitHub Commander Pro

En dual-pane filmanager i Total Commander-stil som Chrome Extension (Manifest V3), der lader dig arbejde direkte mellem en **lokal mappe** og et **GitHub-repository** uden lokal `git`-klient.

Understøtter **atomiske Git Trees API-commits**, rekursiv kopiering/flytning/sletning af hele mapper, **SHA-1-baseret Sync/Diff**, indbygget **F3/F4-filviser/editor med linjenumre**, hurtigfilter og fuld tastaturnavigation.

---

## Indholdsfortegnelse

1. [Funktioner](#funktioner)
2. [Forudsætninger](#forudsætninger)
3. [Installation i Chrome / Edge / Brave](#installation-i-chrome--edge--brave)
4. [Opret et GitHub Personal Access Token (PAT)](#opret-et-github-personal-access-token-pat)
5. [Første opstart og tilslutning](#første-opstart-og-tilslutning)
6. [Betjening og tastaturgenveje](#betjening-og-tastaturgenveje)
7. [Arbejdsgange](#arbejdsgange)
   - [Kopier eller flyt hele mapper (F5 / F6)](#kopier-eller-flyt-hele-mapper-f5--f6)
   - [Sync / Diff (Lokal vs. GitHub)](#sync--diff-lokal-vs-github)
   - [Vis og redigér filer (F3 / F4)](#vis-og-redigér-filer-f3--f4)
   - [Opret ny mappe (F7) og slet (F8)](#opret-ny-mappe-f7-og-slet-f8)
   - [Filter og sortering](#filter-og-sortering)
8. [Filstruktur](#filstruktur)
9. [Sikkerhed og privatliv](#sikkerhed-og-privatliv)
10. [Fejlfinding](#fejlfinding)
11. [Licens](#licens)

---

## Funktioner

- **Dual-pane interface**: Lokal mappe til venstre og GitHub-repository til højre.
- **Atomiske commits via Git Trees API**: Hele mapper og multiselektion uploades, opdateres eller slettes i **ét samlet commit** i stedet for ét HTTP-kald pr. fil.
- **Cursor-baseret betjening**: Placer cursoren på en fil eller mappe og tryk `F5`, `F6` eller `F8` – uden at skulle markere først.
- **Multiselektion**: Marker flere filer/mapper med `Space`, `Insert`, `Ctrl+Klik` eller `Shift+Klik`.
- **SHA-1 Sync/Diff**: Beregner Git-blob-hash lokalt og sammenligner direkte med repositoryets rekursive Git-træ (*Ny*, *Ændret*, *Kun på GitHub*).
- **Indbygget viewer og editor (`F3` / `F4`)**: Med linjenumre og direkte commit ved gem på GitHub.
- **Annullering og aktivitetslog**: Live progress-tæller, `Afbryd`-knap (`AbortController`) og log over alle handlinger og fejl.
- **Husker lokal mappe**: Gemmer root-mappens `DirectoryHandle` i IndexedDB (hvor browseren tillader det) samt GitHub-opsætning i `chrome.storage.local`.

---

## Forudsætninger

- En Chromium-baseret browser med understøttelse af **File System Access API** og **Manifest V3** (Google Chrome, Microsoft Edge eller Brave).
- Et GitHub-repository, du har skriveadgang til.
- Et **GitHub Personal Access Token (PAT)** med adgang til *Contents*.

---

## Installation i Chrome / Edge / Brave

1. Klon eller download dette repository til en lokal mappe på din computer.
2. Åbn browseren og gå til:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Aktivér **Developer mode** (Udviklertilstand) øverst til højre.
4. Klik på **Load unpacked** (Indlæs upakket udvidelse).
5. Vælg den mappe, der indeholder `manifest.json`.
6. Fastgør **GitHub Commander Pro** til værktøjslinjen, og klik på ikonet for at åbne filmanageren i en ny fane.

---

## Opret et GitHub Personal Access Token (PAT)

Det anbefales at bruge et **Fine-grained Personal Access Token** med mindst mulige rettigheder:

1. Gå til **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
2. Klik **Generate new token**.
3. Giv tokenet et navn (f.eks. `GitHub Commander Pro`) og vælg en udløbsdato.
4. Under **Repository access**, vælg **Only select repositories** og udvælg det eller de repositories, du vil administrere.
5. Under **Permissions → Repository permissions**, sæt:
   - **Contents**: `Read and write`
   - (Metadata sættes automatisk til `Read-only`.)
6. Klik **Generate token**, og kopiér tokenet med det samme.

> **Tip:** Brug ikke et token med bredere rettigheder end nødvendigt. Tokenet gemmes lokalt i din browsers `chrome.storage.local`.

---

## Første opstart og tilslutning

1. Klik **Lokal** og vælg den lokale projektmappe. Giv browseren læse- og skriveadgang, når den spørger.
2. Indsæt dit **GitHub Token (PAT)** i feltet øverst.
3. Indtast dit repository som `ejer/repo` (eller indsæt hele URL'en – den normaliseres automatisk).
4. Indtast evt. en **branch** (f.eks. `main` eller `dev`). Hvis feltet er tomt, bruges repositoryets standardbranch.
5. Indtast evt. en standard **Commit-besked**.
6. Klik **Forbind**.

---

## Betjening og tastaturgenveje

| Tast / Handling | Funktion |
| --- | --- |
| `Tab` | Skift aktivt panel (Lokal ↔ GitHub) |
| `Pil op` / `Pil ned` | Flyt cursor |
| `Enter` / Dobbeltklik | Åbn mappe eller vis fil (`F3`) |
| `Backspace` | Gå én mappe op (`[..]`) |
| `Space` | Markér / afmarkér elementet under cursoren |
| `Insert` | Markér / afmarkér og ryk cursoren én linje ned |
| `Ctrl+Klik` | Toggle markering på klikket element |
| `Shift+Klik` | Markér et interval fra cursor til klikket element |
| `F3` | Vis fil i read-only viewer med linjenumre |
| `F4` | Redigér fil og gem direkte (eller commit til GitHub) |
| `F5` | Kopier markerede elementer (eller elementet under cursoren) til modsatte panel |
| `F6` | Flyt markerede elementer (kopierer først, sletter derefter kilden) |
| `F7` | Opret ny mappe i det aktive panel (på GitHub via `.gitkeep`) |
| `F8` | Slet markerede elementer (eller elementet under cursoren) rekursivt |

---

## Arbejdsgange

### Kopier eller flyt hele mapper (`F5` / `F6`)

- **Lokal → GitHub**: Placer cursoren på en mappe (eller marker flere filer/mapper) og tryk `F5`. Extensionen samler alle underfiler, opretter blobs via GitHub API og laver **ét samlet atomisk commit**.
- **GitHub → Lokal**: Placer cursoren på en mappe og tryk `F5`. Extensionen henter repositoryets rekursive træ, downloader alle blobs under mappen og skriver dem til din lokale mappe.
- Ved **`F6` (Flyt)** slettes kilden først, når overførslen er gennemført uden fejl.

> **Vigtigt:** `F6` og `F8` udfører permanente sletninger på lokal disk eller commits med sletning på GitHub. Kontroller altid mål-branch før du sletter eller flytter store mappetræer.

### Sync / Diff (Lokal vs. GitHub)

1. Åbn den lokale mappe i venstre panel og den tilsvarende GitHub-sti i højre panel.
2. Klik **Sync/Diff**.
3. Extensionen beregner Git SHA-1 blob-hash for dine lokale filer og sammenligner med GitHub-træet.
4. Dialogen viser:
   - **Ny** (`ADDED`): Findes kun lokalt.
   - **Ændret** (`MODIFIED`): Forskelligt indhold/hash mellem lokal og GitHub.
   - **Kun på GitHub** (`DELETED_LOCAL`): Findes på GitHub, men ikke lokalt.
5. Klik **Upload ændrede → GitHub (1 commit)** for at pushe alle nye og ændrede filer i ét commit.

### Vis og redigér filer (`F3` / `F4`)

- Tryk `F3` på en tekstfil for at inspicere den med linjenumre.
- Tryk `F4` for at redigere filen. På GitHub gemmes ændringen som et direkte commit.

### Opret ny mappe (`F7`) og slet (`F8`)

- Git tracker ikke tomme mapper direkte, så `F7` på GitHub opretter en tom `.gitkeep`-fil i den nye mappe.
- `F8` på en mappe fjerner alle underfiler (lokalt med `removeEntry(..., { recursive: true })` og på GitHub via ét samlet Git Tree commit).

### Filter og sortering

- Brug **Filter**-feltet til glob-mønstre og ekskluderinger adskilt af komma, f.eks.:
  - `*.js, *.html, *.css`
  - `!node_modules, !.git, !*.log`
- Klik på kolonneoverskrifterne (**Navn**, **Størrelse**, **Ændret/Type**) for at sortere stigende eller faldende.

---

## Filstruktur

```text
github-commander/
├── manifest.json          # Chrome Extension Manifest V3-konfiguration
├── background.js          # Service worker der åbner manager.html ved klik på ikon
├── manager.html           # Dual-pane brugerflade og modale dialoger
├── styles.css             # Dark theme og layout
├── src/
│   ├── app.js             # UI-state, tastaturnavigation, events og transfer-flow
│   ├── github-api.js      # GitHub REST & Git Trees API-klient (atomiske commits)
│   ├── local-fs.js        # File System Access API og IndexedDB handle-lagring
│   └── diff.js            # SHA-1 Git blob-hash sammenligning (lokal vs. GitHub)
├── README.md              # Denne manual
├── CHANGELOG.md           # Versionshistorik
├── SECURITY.md            # Sikkerhedsretningslinjer
├── LICENSE                # MIT-licens
├── .gitignore             # Filer der ignoreres af Git
└── .gitattributes         # Ensartede linjeskift (LF)
```

---

## Sikkerhed og privatliv

- Extensionen kommunikerer **kun** med `https://api.github.com/*`.
- Der bruges ingen tredjeparts-servere, telemetry eller eksterne scripts.
- Dit GitHub-token gemmes lokalt i din browser (`chrome.storage.local`) og sendes udelukkende i `Authorization`-headeren til GitHub API.
- **Commit aldrig** dit token, `.env`-filer eller test-konfigurationer til et offentligt repository.

---

## Fejlfinding

- **`GitHub 401: Bad credentials`**: Tjek at dit PAT er gyldigt, ikke er udløbet og er indsat uden ekstra mellemrum.
- **`GitHub 403 / 404` ved upload eller sletning**: Kontroller at dit Fine-grained PAT har **Contents: Read and write** på det pågældende repository, og at `ejer/repo` og `branch` er stavet rigtigt.
- **Manglende adgang til lokal mappe efter genstart**: Browseren kan nulstille skrive-tilladelsen på gemte handles; klik **Lokal** og vælg mappen igen.
- **Overførsel tager lang tid på store projekter**: Brug filterfeltet (f.eks. `!node_modules, !.git`) før `F5` eller `Sync/Diff`, så kun relevante kildefiler behandles.

---

## Licens

Udgivet under [MIT-licensen](LICENSE).