---
name: "Cotton Cloud Paper — Design System"
description: "Soft blush-pink, airy stationery and paper goods inventory management system with crisp white cards, warm rose-pink actions, and high-contrast plum-charcoal typography."
---

## Overview

Cotton Cloud Paper is a clean, modern, and airy inventory management system designed for stationery and paper goods businesses (*Sistema de Gestión de Inventarios para Papelería*). The interface evokes the tactile calm of fine paper, pastel notebooks, and organized studio shelves while maintaining the clarity and precision of an operational SaaS tool.

The design blends **Minimalism** (generous breathing room, crisp white surfaces, restrained ornament) with **Modern Operational UI** (clear typographic hierarchy, tabular numerals, scannable tables, and unmistakable status indicators). Every label, menu, button, and sample record is written in natural Spanish.

## Colors

The palette anchors on an ultra-soft blush-pink canvas (`#FDF2F6`) paired with crisp white cards (`#FFFFFF`) framed by delicate rose-pink borders (`#F3D1DE`). Primary actions, active navigation items, and key alert badges use warm rose-pink (`#E05284`) with white text, while secondary accents and hover states use pastel cotton-pink (`#FCE7F0`). Text relies on dark plum-charcoal (`#2D1B24`) for primary headings and data, and muted mauve (`#6E5260`) for secondary labels.

- **Brand & Surface Tokens:** Preserved verbatim from the Cotton Cloud Paper palette (`blush-canvas`, `surface-card`, `rose-border`, `rose-primary`, `cotton-pink`, `plum-ink`, `mauve-muted`).
- **Tonal & Semantic Extensions:** Derived from the `#E05284` primary and `#2D1B24` neutral tonal spreads for accessible small-text links (`primary-deep`), semantic status pills (`success`, `warning`, `error`), and subtle hover/container states.

```yaml
colors:
  blush-canvas: "#FDF2F6"
  surface-card: "#FFFFFF"
  rose-border: "#F3D1DE"
  rose-primary: "#E05284"
  rose-action: "#C93B6E"
  rose-primary-hover: "#AD295D"
  cotton-pink: "#FCE7F0"
  cotton-pink-soft: "#FFECF2"
  plum-ink: "#2D1B24"
  mauve-muted: "#6E5260"
  primary-deep: "#AD295D"
  rose-coral: "#D9436B"
  rose-coral-bg: "#FFECEF"
  success: "#006E21"
  success-bg: "#E6F6EA"
  warning: "#9A5B00"
  warning-bg: "#FFF4E0"
  error: "#BA1A1A"
  error-bg: "#FFEDEA"
  light:
    primary: "#AD295D"
    on-primary: "#FFFFFF"
    secondary: "#6E5260"
    on-secondary: "#FFFFFF"
    surface: "#FDF2F6"
    on-surface: "#2D1B24"
    surface-variant: "#FCE7F0"
    on-surface-variant: "#6E5260"
    outline: "#F3D1DE"
```

## Typography

**Red Hat Display** brings geometric clarity and approachable warmth to headings and KPI figures. **Commissioner** handles all body copy, navigation, form labels, and data tables with high legibility at small sizes. **Spline Sans Mono** is used for SKUs, barcodes, and tabular inventory codes.

```yaml
typography:
  display-lg:
    fontFamily: "Red Hat Display"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 44px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Red Hat Display"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 36px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Red Hat Display"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-md:
    fontFamily: "Red Hat Display"
    fontSize: 22px
    fontWeight: 600
    lineHeight: 28px
    letterSpacing: -0.15px
  title-lg:
    fontFamily: "Red Hat Display"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: 0px
  title-md:
    fontFamily: "Commissioner"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Commissioner"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Commissioner"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Commissioner"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Commissioner"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0.1px
  label-md:
    fontFamily: "Commissioner"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Commissioner"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-sm:
    fontFamily: "Spline Sans Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.2px
```

## Layout & Spacing

The application uses a persistent left sidebar navigation shell (`260px` wide) paired with a fluid main content area (`max-w-[1440px]`) and a sticky top utility bar (`68px` height). Standalone authentication screens center a single card (`440px` max width) over the blush-pink canvas. A strict 4px/8px spacing rhythm keeps internal card padding (`20px`–`24px`) distinct from page-level grid gutters (`24px`).

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 32px
  page-margin: 24px
```

## Elevation & Depth

Depth is achieved through **low-contrast rose-tinted borders** (`1px solid #F3D1DE`) on crisp white cards (`#FFFFFF`) over the blush-pink canvas (`#FDF2F6`), paired with ultra-soft ambient shadows (`0 4px 20px -4px rgba(45, 27, 36, 0.05)`). Interactive rows and navigation items use pastel cotton-pink (`#FCE7F0`) surface shifts on hover rather than heavy drop shadows.

## Shapes

The shape language balances friendly stationery softness with crisp tabular structure:
- **Cards and containers:** `14px` (`rounded-card`)
- **Buttons, inputs, and standard badges:** `8px` (`rounded-DEFAULT` / `rounded-control`)
- **Status pills and user avatars:** `9999px` (`rounded-full`)

```yaml
rounded:
  sm: 6px
  DEFAULT: 8px
  control: 8px
  card: 14px
  lg: 14px
  full: 9999px
```

## Motion & Micro-interaction

Interactions feel crisp, light, and unhurried—like turning a smooth sheet of paper. State changes on buttons, table rows, and navigation items respond within `120ms` using `ease-out`, while modals or dropdowns enter over `200ms`. Only `transform`, `opacity`, and color properties animate.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Language:** All UI labels, menus, buttons, tooltips, and sample stationery data are in natural Spanish.
- **Tone of voice:** Clear, warm, and organized—like a trusted studio operations partner. Avoid robotic error codes or overly casual slang.
- **Capitalisation:** Sentence case across headings, navigation items, buttons, and table headers (e.g., *Alertas de reabastecimiento*, *Generar orden*, *Stock disponible*).
- **Numbers & currency:** Use `tabular-nums` for all stock counts, percentages, and prices formatted with `$` and two decimals or clean thousands separators (e.g., `$18.50`, `1,248`).
- **Icons:** Use clean Material Symbols Outlined line icons (`inventory_2`, `menu_book`, `folder_open`, `sell`, `bar_chart`, `notifications`, `cloud`) uniformly across navigation, KPI cards, and action buttons.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Table** → `@components/table.html` — `table-standard`, `table-interactive`, `table-selectable`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`
