# Contributing translations

Thanks for helping translate MediaGo! This guide walks you through adding a new language from scratch with live preview via Vite HMR.

## TL;DR

```shell
git clone https://github.com/mediago-dev/mediago.git
cd mediago
one setup
one dev:electron
```

1. Copy `packages/common/src/i18n/resources/en.ts` to `<lang>.ts` and translate every value.
2. Register the new locale in shared resources, resolver, Settings & Sign-in dropdowns, and (optionally) the browser extension.
3. Open **Settings → Language**, pick your locale, and iterate with Vite HMR.
4. Run `one check` and open a PR.

## Where strings live

- **Main app UI & Player UI** (desktop + self-hosted web):
  `packages/common/src/i18n/resources/{en,it,zh,zh-TW}.ts`
- **Browser extension** (separate catalog):
  `packages/mediago-extension/src/i18n/resources/{en,it,zh,zh-TW}.ts`

Resources are plain TypeScript modules exporting a flat object of `key: "translation"` pairs. Keys are shared across languages; only values change.

## Adding a new language end-to-end

Example: French (`fr`).

### 1. Create the resource file

Copy `packages/common/src/i18n/resources/en.ts` to `fr.ts` and translate every **value**, leaving keys untouched. Add the new language display key (e.g. `french: "Français"`) to every resource file (`en.ts`, `it.ts`, `zh.ts`, `zh-TW.ts`, and `fr.ts`).

### 2. Register the resource

1. **`packages/common/src/i18n/resources/index.ts`** — import and export the new locale in `i18nResources` and `SUPPORTED_LANGUAGES`.
2. **`packages/common/src/i18n/config.ts`** — widen `ResolvedAppLanguage` and update `resolveAppLanguage`.
3. **`packages/common/src/types/index.ts`** — add the locale to `AppLanguage`.
4. **`apps/ui/index.html`** — include the locale code in the inline boot-language script so the splash screen renders in the right language before React hydrates.

### 3. Add dropdown options

- **`apps/ui/src/pages/setting-page/setting-sections.tsx`** — add the new option to the Language `<SettingSelectField>` in `BasicSettingsCard`.
- **`apps/ui/src/pages/signin-page/index.tsx`** — add the new option to `languageOptions`.
- **`apps/ui/src/player/player-app.tsx`** (optional) — register the matching `video.js/dist/lang/<lang>.json` locale if available.

### 4. (Optional) Translate the browser extension

Add the locale under `packages/mediago-extension/src/i18n/resources/` and update:

- `packages/mediago-extension/src/i18n/language.ts` and `index.ts`
- `packages/mediago-extension/src/shared/types.ts` (`ExtensionLanguage`)
- `packages/mediago-extension/src/options/components/LanguageCard.tsx`
- `packages/mediago-extension/public/_locales/<lang>/messages.json`

## Submitting the PR

- **Branch**: `i18n/add-<lang>` (e.g. `i18n/add-fr`).
- **Commit**: Conventional Commits, e.g. `feat(i18n): add French translation`.
- Include screenshots of **Settings → Language** and one main screen, plus confirmation that `one check` passes locally.

## Tips

- **Keep placeholders intact.** Tokens like `{{count}}` or `{{name}}` are interpolated at runtime — copy them verbatim.
- **Natural phrasing beats literal translation.**
- **Need UI context?** Grep the key across the repo (e.g. `rg '"displayLanguage"'`).
