# KriSHE Carbon — monorepo guidance

Workspaces: `Web` (Next.js 16, Tailwind v4 admin portal), `Mobile` (Expo / React Native
offline-first field app), `Backend` (NestJS), `packages/shared` (types, validation and
business rules imported by both clients), `Hardware` (ESP32 kiln firmware).

## UI and design work

The design system is the single source of truth for every UI change in `Web` and
`Mobile` — brand tokens, type scale, spacing, component rules, accessibility floors,
field-UX constraints and the current list of known drift:

@.cursor/rules/design-system.mdc

Read it before writing a screen, a component or a style. It is also loaded automatically
by Cursor (`alwaysApply: true`), so both tools work from the same rules.

## Running the mobile app

@.cursor/rules/mobile-device.mdc
