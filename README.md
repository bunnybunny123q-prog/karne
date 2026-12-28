# Rzuty Karne 3D

Kompletna, przeglądarkowa gra 3D o rzutach karnych z trybem **multiplayer online 1 na 1**, grą przeciwko komputerowi (łatwy, średni, trudny), trybem dla 2 graczy na jednym urządzeniu oraz treningiem.

Wszystkie modele 3D, tekstury (`CanvasTexture`), ikony PWA i dźwięki (`Web Audio API`) są generowane wyłącznie w kodzie — bez zewnętrznych plików.

## Technologie
- **Klient:** Vite + TypeScript + Three.js
- **Serwer:** Node.js + Express + Socket.IO (ten sam serwer serwuje zbudowanego klienta z `dist/`)
- **Współdzielona fizyka:** `shared/physics.ts` (stały krok 240 Hz + adaptacyjne podkroki przeciw przenikaniu przez słupki, poprzeczkę, bramkarza i siatkę; grawitacja, opór powietrza, efekt Magnusa/podkręcenie)
- **Brak bazy danych:** pokoje i mecze działają w pamięci serwera

## Sterowanie
- **Strzał (jeden gest):** przeciągnij palcem lub myszą w stronę bramki.
  - Kierunek = cel strzału
  - Szybkość i długość = siła (zbyt mocny strzał jest mniej celny!)
  - Łuk przesunięcia = podkręcenie (efekt Magnusa)
- **Obrona:** dotknij lub kliknij miejsce w bramce, w które ma rzucić się bramkarz.

## Funkcje
- Wymiary zgodne z przepisami: bramka `7,32 × 2,44 m`, punkt karny `11 m`
- Seria po 5 rzutów na drużynę na zmianę + nagła śmierć + automatyczne wykrywanie wygranej matematycznej
- Multiplayer online:
  - 5-znakowy kod pokoju i link zaproszenia (`?room=KOD`)
  - Tajność wyborów: przeciwnik nie otrzymuje strzału ani wyboru bramkarza, dopóki obaj nie zatwierdzą
  - Serwer autorytatywnie liczy fizykę i wysyła identyczny tor lotu piłki obu graczom
  - Limit czasu na ruch: `10 s` (po czasie ruch losowy)
  - Powrót po utracie połączenia / odświeżeniu / przejściu telefonu w tło: `30 s` (potem walkower)
  - Rewanż oraz komunikaty statusu (`Łączę z serwerem...`, `Czekam na przeciwnika...`)
- Stadion nocą: reflektory, trybuny z animowaną publicznością, linie na murawie, siatka uginająca się po golu, powtórki z opcją pominięcia
- Fikcyjne polskie drużyny (bez prawdziwych klubów i logo)
- Dźwięki Web Audio API + przycisk wyciszenia
- PWA: `manifest.webmanifest`, ikony PNG (`192×192`, `512×512`, `maskable`) i `sw.js` (tryby bez sieci działają offline)

## Uruchomienie lokalne

Wymagany **Node.js 18+**.

```bash
npm install
npm run build
npm start
```

Otwórz w przeglądarce: `http://localhost:3000`.

### Tryb developerski (opcjonalnie)
W jednym terminalu uruchom serwer:
```bash
npm run dev:server
```
W drugim terminalu uruchom klienta Vite z hot-reload:
```bash
npm run dev:client
```
Otwórz `http://localhost:5173`.

## Publikacja na GitHub

1. Utwórz nowe repozytorium na [github.com](https://github.com) (np. `rzuty-karne-3d`).
2. W katalogu projektu uruchom:
```bash
git init
git add .
git commit -m "Pierwsza wersja gry Rzuty Karne 3D"
git branch -M main
git remote add origin https://github.com/TWOJA_NAZWA/rzuty-karne-3d.git
git push -u origin main
```

## Wdrożenie na Render (krok po kroku)

Projekt zawiera gotowy plik `render.yaml` (`type: web`, `runtime: node`, `plan: free`).

1. Zaloguj się na [render.com](https://render.com) (najwygodniej kontem GitHub).
2. Kliknij **New +** → **Blueprint** (automatycznie odczyta `render.yaml`) lub **Web Service**.
3. Wybierz repozytorium `rzuty-karne-3d`.
4. Jeśli konfigurujesz ręcznie jako **Web Service**, ustaw:
   - **Runtime:** `Node`
   - **Plan:** `Free`
   - **Build Command:** `npm ci --include=dev && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
5. Kliknij **Create Web Service** / **Apply**.
6. Po zbudowaniu Render udostępni publiczny adres `https://TWOJA-APLIKACJA.onrender.com`.
   - Serwer automatycznie nasłuchuje na `process.env.PORT` i `0.0.0.0`.
   - Klient łączy się z tym samym adresem (bez hardkodowanego URL).
   - Na darmowym planie Render usypia nieaktywny serwis — pierwsze wybudzenie może potrwać ok. 1 minutę (gra wyświetla odpowiedni komunikat).

## Struktura plików
- `shared/constants.ts` — stałe boiska, fizyki, drużyny, typy i walidacja
- `shared/physics.ts` — autorytatywna fizyka piłki, kolizje bez przenikania i kinematyka bramkarza
- `shared/rules.ts` — logika serii karnych, nagłej śmierci i AI
- `server/roomManager.ts` — pokoje, tajność wyborów, timery 10 s / 30 s, rewanż
- `server/index.ts` — serwer Express + Socket.IO + serwowanie klienta
- `src/textures.ts` — proceduralne tekstury `CanvasTexture`
- `src/audio.ts` — proceduralne dźwięki Web Audio API
- `src/scene.ts` — scena 3D Three.js, kamera responsywna, deformacja siatki, animacje
- `src/input.ts` — obsługa gestów `Pointer Events` (dotyk i mysz)
- `src/net.ts` — klient Socket.IO z `sessionStorage` do wznawiania sesji
- `src/game.ts` — główny kontroler rozgrywki i UI
- `scripts/generate-icons.mjs` — generator ikon PNG bez zewnętrznych bibliotek
- `public/sw.js` — Service Worker dla trybów offline
- `render.yaml` — konfiguracja wdrożenia na Render
