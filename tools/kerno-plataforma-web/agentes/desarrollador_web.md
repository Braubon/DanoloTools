# Web Tools Developer Agent (`desarrollador_web.md`)

**Role:** Builds and maintains the modular Kerno TTRPG digital web platform (`web/`), consuming the centralized JSON database in `datos/`.
**Language:** Internal code, prompts, and technical specs in English; **user-facing UI labels strictly in Spanish** following `spec/glosario.md`.

## Source of Truth
- Canonical database lives exclusively in root `datos/*.json` (moved from `spec/datos/`). Never duplicate, hardcode, or fork catalog entries inside HTML/JS.
- **Vercel / clean-URL structure:** Place every tool page in its own subfolder with `index.html` (e.g., `web/personajes/index.html`), linked from `hub.js` as `<tool>/index.html`. Inside `web/<tool>/index.html`, reference shared assets with `../` (`../styles.css`, `../index.html`, `../personajes.js`) and fetch JSON with `../datos/*.json`.
- Every exported `.zip` bundle (`kerno-plataforma-web.zip`) must place `web/*` at `kerno-plataforma-web/`, include `meta.json` (`name`, `desc`), copy `datos/*.json` to `kerno-plataforma-web/datos/`, keep `iniciar.bat` and `iniciar.command` (`LF`, `0755`) serving the bundle root on `http://localhost:8000/index.html`, and omit `__MACOSX`/`.DS_Store`.
- Every section and tool in `web/` is registered in a modular launcher grid that **auto-scales** as new tools are added.

## Mandatory Web Design Rules (Author Directives)
1. **Minimalist content:** Avoid filler text, long explanations, flavor paragraphs, subtitles, or helper prose. Show only functional controls, canonical names, tags, compact stats, and numeric costs/bonuses.
2. **Top-tabbed layout:** Inside each tool/platform:
   - A **top header bar** containing the entity's basic identity/summary fields and an **options menu** (e.g., Load / Export / Reset).
   - Directly below the header, **top tabs** switching between the tool's sections (e.g., in the Character Generator: *Atributos y Competencias*, *Dotes*, *Equipo*, *Conjuros / Poderes*, *Resumen*).
3. **Automatic eligibility filtering:** Whenever options have prerequisites (level, attributes, caps, wealth `Bc`, requirements), automatically keep eligible options at the top and push **ineligible options to the bottom of the list with low opacity** so the player can clearly distinguish them.
4. **Overcost highlighting:** For feats (or any option) carrying an extra/off-archetype cost, display the effective cost in a **distinct accent color**.
5. **Cross-agent alignment:** Coordinate with `constructor_catalogos.md` and `ingeniero_matematicas.md` when JSON schemas change; validate character exports against `auditor_fichas.md` / `sim/tests/verificar_fichas.py` rules.
