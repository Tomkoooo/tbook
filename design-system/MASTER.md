# tBook Design System — Master

> **Lookup rule:** when building a page, check `design-system/pages/<page>.md` first.
> If it exists, its rules override this file. Otherwise follow this file.

**Domain:** modern B2B operational SaaS dashboard (admin console for multi-tenant event booking)
**Stack:** Next.js 15 (App Router, RSC) · Tailwind CSS v4 (CSS-first `@theme`) · shadcn/ui (`new-york`, Radix, Lucide)
**Generated:** 2026-10-31 with the `ui-ux-pro-max` engine (v2.15), then mapped onto this codebase. See [Sources](#sources).
**Revised:** 2026-11 to follow the **tCrm template patterns** (`tCrm-templete/docs/06-design-tokenek.md`, `07-datatable.md`, `08-ui-komponensek.md`): status tone set with solid / soft / border variants, chart palette, `KpiTile` / `Panel` / `Container`, the page header pattern, empty-state variants, compact data tables, mobile rules, print rules. The template describes a different (Hungarian ERP) app, so only its patterns are used. The console keeps English labels and tBook's own rules in `AGENTS.md`.
**Tokens revised:** 2026-11, a second pass moved the colour tokens themselves onto the template's system: oklch zinc neutrals, orange `--primary`, deep-blue `--secondary`, `.dark` class via `next-themes`. The old sky/slate palette and the `--tbook-*` layer are gone (see §1).

---

## 0. How this maps onto the code

`apps/web/src/app/globals.css` follows the tCrm template (`06-design-tokenek.md`): the shadcn variables are written **directly in oklch** on `:root` (light) and in one `.dark` block, and `@theme inline` exposes them to Tailwind as `bg-background`, `text-primary`, `bg-success-soft` … There is no intermediate `--tbook-*` layer any more. Change colours in those two blocks only.

In components, use Tailwind semantic classes (`bg-card`, `text-muted-foreground`, `border-border`) and never raw hex or palette classes (`bg-red-500`). The only `dark:` utilities left are the shadcn defaults inside `components/ui/*`, which work because of `@custom-variant dark (&:is(.dark *))`; pages do not need their own `dark:` because every token already has a dark value.

### Where the engine was overridden

| Engine pick | Decision | Why |
|---|---|---|
| Style: **Glassmorphism** (from the generic "SaaS (General)" product row) | **Rejected** for the console. Use **Data-Dense Dashboard + Flat/Minimal** instead. | The engine's own product row lists *Dashboard Style: Data-Dense + Real-Time Monitoring*. Backdrop blur behind dense tables lowers contrast and costs paint time. The engine rates it ⚠ for both performance and accessibility. Blur is allowed only on the modal overlay. |
| Page pattern: **Hero + Features + CTA** | Applies to **storefront/marketing pages only**, never to `(admin)`. | This is a landing-page pattern. The console uses the app-shell layout in §3. |
| Fonts via `@import url(fonts.googleapis.com)` | Load with **`next/font`** instead. | The engine's own Next.js guideline (severity Medium) says to self-host and avoid layout shift. |
| Button hover `translateY(-1px)`, card hover lift + `cursor:pointer` on every card | Dropped for static cards and dense UI. | It conflicts with the engine's own "no layout-shifting hovers" rule. Lift and pointer go only on cards that are clickable. |

---

## 1. Colour

### 1.1 Brand: orange and deep blue

Brand is exactly two tokens (template rule 4). A customer's colours replace these and nothing else.

| Token | Light | Dark | Notes |
|---|---|---|---|
| `--primary` | `oklch(0.58 0.1714 43.33)` (orange) | `oklch(0.92 0.004 286.32)` (neutral light) | Main button, link, active control. In dark mode it is deliberately neutral. |
| `--primary-foreground` | `oklch(1 0 0)` (white) | `oklch(0.21 0.006 285.885)` | Text on `--primary`. |
| `--secondary` | `oklch(0.1711 0.0689 268.79)` (deep blue) | `oklch(0.3 0.06 268.79)` | Lifted in dark so it stays visible on a near-black page. |
| `--secondary-foreground` | `oklch(0.985 0 0)` | `oklch(0.985 0 0)` | |
| `--sidebar-primary` | `oklch(0.58 0.1714 43.33)` | `oklch(0.58 0.1714 43.33)` | In dark mode the orange shows up here (active sidebar item, brand marks). |

**AA adjustment.** The template's orange, `oklch(0.687 0.1972 43.33)`, gives only **3.03:1** with white button text. The hue is kept and the lightness lowered to **0.58** (chroma trimmed to 0.1714, the sRGB limit at that lightness), which gives **4.60:1**. It is still orange.

### 1.2 Neutrals and base tokens (shadcn New York + zinc)

| Token | Light | Dark |
|---|---|---|
| `--background` / `--foreground` | `oklch(1 0 0)` / `oklch(0.141 0.005 285.823)` (19.9:1) | `oklch(0.141 0.005 285.823)` / `oklch(0.985 0 0)` |
| `--card`, `--popover` (+ `-foreground`) | white / foreground | `oklch(0.21 0.006 285.885)` / `oklch(0.985 0 0)` |
| `--muted` | `oklch(0.967 0.001 286.375)` | `oklch(0.274 0.006 286.033)` |
| `--card-header` (`bg-card-header`) | `oklch(0.94 0.004 286.375)` | `oklch(0.26 0.006 286.033)` |
| `--muted-foreground` | `oklch(0.54 0.016 285.938)` (4.6:1 on muted, 5.1:1 on white) | `oklch(0.705 0.015 286.067)` |
| `--accent` / `--accent-foreground` | = muted / `oklch(0.21 0.006 285.885)` | = muted / `oklch(0.985 0 0)` |
| `--destructive` | `oklch(0.577 0.245 27.325)` (white on it 4.76:1) | `oklch(0.704 0.191 22.216)` |
| `--border`, `--input` | `oklch(0.92 0.004 286.32)` | `oklch(1 0 0 / 10%)`, `oklch(1 0 0 / 15%)` |
| `--ring` | `oklch(0.705 0.015 286.067)` | `oklch(0.552 0.016 285.938)` |
| `--sidebar`, `--sidebar-foreground` | `oklch(0.985 0 0)` / `oklch(0.141 0.005 285.823)` | `oklch(0.21 0.006 285.885)` / `oklch(0.985 0 0)` |
| `--sidebar-accent` (+ `-foreground`), `--sidebar-border`, `--sidebar-ring` | muted-like zinc | muted-like zinc, border `oklch(1 0 0 / 10%)` |

`--muted-foreground` is `0.54` rather than the template's `0.552`: at 0.552 it reads only 4.39:1 on `--muted` (table headers, tinted rows), which fails AA.

### 1.3 Status tones (tCrm pattern)

Six tones carry meaning, not brand: `success`, `warning`, `danger`, `info`, `note`, `neutral`. Never retint them for a customer. Each has the template's **five token roles** (`--{tone}`, `--{tone}-foreground`, `--{tone}-soft`, `--{tone}-soft-foreground`, `--{tone}-border`) and these Tailwind utilities:

| Utility | Role | Use |
|---|---|---|
| `bg-{tone}` + `text-{tone}-foreground` | solid + foreground | Solid fill: dot, counter, bar |
| `text-{tone}` | solid, as text | Emphasised text or icon on the page background (e.g. `text-warning`) |
| `bg-{tone}-soft` + `text-{tone}-soft-foreground` | soft + soft-foreground | Tinted surface: badge, notice, highlighted row, KPI icon chip |
| `border-{tone}-border` | border | Frame of a tinted surface |
| `bg-{tone}-muted` | alias of `-soft` | Older name; still works |

| Tone | Scale | Meaning |
|---|---|---|
| `success` | emerald | done, valid, healthy |
| `warning` | amber | pending, needs attention |
| `danger` | red | failed, cancelled, error |
| `info` | sky | new, informational |
| `note` | violet | log, remark, system entry (tags) |
| `neutral` | zinc | expired, off, no state |

Light: solid = the 700 step (white foreground, 5.0 to 7.7:1; red 6.4:1), soft = 100, soft-foreground = 800, border = 200. Dark: solid = the 400 step with a 950 foreground, soft = 950, soft-foreground = 300, border = 900. The solid doubles as text colour, so it also passes 4.5:1 on `--background` and `--card`.

`Badge` has the matching variants (`success`, `warning`, `danger`, `info`, `note`, `neutral`, plus `solid-*` for counters), and so do `Alert` / `Notice`. **A status never picks a colour in a page.** It goes through `lib/status-tones.ts`: `*_STATUS_TONES` maps, `toneFor()`, and `TONE_CLASSES` (`chip`, `soft`, `solid`, `text`, `dot`, `border`) for non-badge surfaces.

**Contrast is tested.** `src/lib/theme-contrast.test.ts` reads `globals.css` and asserts at least 4.5:1 for every foreground/background pair above in light and dark. Change a token and run `npm test`.

### 1.4 Dark mode

Dark mode is the **`.dark` class on `<html>`**, managed by `next-themes`: the root layout wraps the app in `<ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange storageKey="tbook-theme">` and `<html>` has `suppressHydrationWarning`. The default follows the OS (`system`); dark is never forced. `ThemeToggle` (Light / Dark / System menu, no props) calls `useTheme().setTheme`. `storageKey="tbook-theme"` is the key the first toggle used, so choices saved earlier carry over; there is no inline init script of our own (next-themes injects its own).

`globals.css` has **one** `.dark { … }` block (inside `@media not print`, so paper is always light; print also forces `color-scheme: light`). Tailwind's `dark:` variant is `@custom-variant dark (&:is(.dark *))`. Never add a second dark block or a `data-theme` attribute.

Engine anti-pattern: **"Dark mode by default."** Respected.

### 1.5 Data / chart colours

Data-Dense style: neutral chrome, with colour reserved for data. For series, use `--chart-1..5` (`var(--chart-N)` or `bg-chart-N`, in this fixed order, as in the template): **blue, orange, aqua, yellow, amber**. Dark mode has its own, brighter values. One y-axis per chart. **Do not** reuse the status red or green as series colours, because they mean alerts. Yellow and amber are close, so don't rely on them alone to tell two series apart (add labels or markers). When a chart library can't take a CSS variable, read the theme from `useTheme().resolvedTheme`. For anything with charts, run the `dataviz` skill.

### 1.6 Other tokens

| Token | Value | Use |
|---|---|---|
| `--radius` | 0.625rem (10px); `rounded-sm/md/lg/xl/2xl` derive from it (-4, -2, 0, +4, +8px) | Cards use `rounded-xl`, controls `rounded-md` |
| `--row-h-compact` / `--row-h-comfortable` / `--row-h-touch` | 2.25 / 2.75 / 3.5rem | Table row heights (`DataTable` `density`) |
| `--header-h` | 3.5rem | Console header |
| `num` utility | `tabular-nums` | Figures that line up in columns |

`viewport.themeColor` in the root layout is a light/dark pair (`#ffffff` / `#09090b`, the `--background` values); the web app manifest uses `#ffffff` for `theme_color` and `background_color`, `start_url: "/"`, `scope: "/"`.

### 1.7 Changing the brand (white-label)

1. `--primary`, `--secondary` (light) and `--sidebar-primary` (dark) in oklch.
2. Run `npm test` (the contrast test) and check white (or the chosen foreground) on `--primary` is at least 4.5:1.
3. Update `themeColor` / manifest colours if the surface colours changed.
4. Do not touch the tones: they carry meaning, not brand.

---

## 2. Typography

### 2.1 Engine picks

| Source | Heading | Body | Notes |
|---|---|---|---|
| `--design-system` (primary) | **Plus Jakarta Sans** | **Plus Jakarta Sans** | "friendly, modern, SaaS, clean, professional". Best for SaaS, dashboards, B2B, productivity. Weights 300–700. |
| typography search "dashboard data dense" | Fira Code | Fira Sans | "Dashboard Data" pairing: mono for data, sans for labels |

**Decision (updated 2026-10-31, owner's choice):** **Geist** as the single UI family and **Geist Mono** as `font-mono` for codes and IDs (order numbers, voucher codes, ticket refs). This replaces the engine's Plus Jakarta Sans pick. Numbers in tables and KPIs use the sans with `tabular-nums`.

### 2.2 Loading (Next.js)

`next/font` self-hosts the fonts, with no layout shift. They are set once on `<body>` in `apps/web/src/app/layout.tsx`:

```tsx
import { Geist, Geist_Mono } from "next/font/google";
const sans = Geist({ subsets: ["latin", "latin-ext"], variable: "--font-geist", display: "swap" });
const mono = Geist_Mono({ subsets: ["latin", "latin-ext"], variable: "--font-geist-mono", display: "swap" });
```

`latin-ext` covers the Hungarian ő and ű. `globals.css` maps the two variables onto Tailwind's `font-sans` and `font-mono`.

### 2.3 Scale (data-dense: 12–14px working sizes)

| Use | Size / line-height | Weight | Tailwind |
|---|---|---|---|
| Page title | 22px / 28px | 600 | `text-[22px] leading-7 font-semibold` |
| Section / card title | 16px / 24px | 600 | `text-base font-semibold` |
| Body, forms | 14px / 20px | 400 | `text-sm` |
| Table cell | 13–14px / 20px | 400 (numbers `tabular-nums`) | `text-[13px]` or `text-sm` |
| Meta, helper, table header | 12px / 16px | 500 | `text-xs font-medium text-muted-foreground` |
| KPI value | 24–28px / 32px | 600, `tabular-nums` | `text-2xl font-semibold tabular-nums` |

Inputs must be at least **16px on mobile** (the engine's input spec) so that iOS does not zoom on focus. Use `text-base md:text-sm`, which shadcn `Input` already does.

---

## 3. Layout patterns

### 3.1 App shell (engine "Data-Dense Dashboard" variables)

| Token | Engine value | Notes |
|---|---|---|
| `--sidebar-width` | 240px | shadcn Sidebar default is 16rem (256px). Either is fine; set `--sidebar-width: 15rem` on `SidebarProvider` to match. |
| `--header-height` | 56px | `AdminHeader`: `h-14`, sticky, `border-b` |
| `--grid-gap` | 8px | Use **8px inside widgets** and **16px (`gap-4`) between cards**. `gap-4` (16px) stays as the page rhythm. |
| `--card-padding` | 12px | `p-3` for KPI and compact cards. Form and detail cards use `p-4`/`p-6` (shadcn Card default). |
| `--table-row-height` | 36px | `h-9` rows. Use 44px (`h-11`) on touch layouts. |
| Grid | 12 columns | `grid grid-cols-12 gap-4`. KPI cards `col-span-12 sm:col-span-6 xl:col-span-3`. |

The structure already exists in `app/(admin)/admin/layout.tsx`:

```
SidebarProvider                        ← at layout level (shadcn rule, severity High) ✔ already done
├── AppSidebar (collapsible="icon")    ← org switcher · nav groups · user menu
└── SidebarInset
    ├── AdminHeader  h-14 sticky       ← SidebarTrigger · Breadcrumb · ⌘K Command · actions
    └── main  p-4 md:p-6  max-w-[1440px]  flex-col gap-6
        ├── PageTitle (back link · title · status · description · actions)
        ├── KpiGrid of KpiTile
        ├── FilterBar (GET form; secondary filters under "More filters")
        └── Panel / SectionCard holding a DataTable, or detail content
```

### 3.2 Page archetypes

| Archetype | Pattern (engine source) | Must-haves |
|---|---|---|
| **Overview** | Data-Dense: KPI row above charts and tables | KPI cards show value, delta and period. Skeletons while loading. |
| **List / index** (events, bookings, orders) | Data-Dense: sortable table, filters, sticky header | shadcn `Table` (not a div grid), sortable headers, sticky `thead`, `overflow-x-auto` wrapper, empty state, pagination, export |
| **Detail** (event → day → booking) | Drill-Down: summary to detail, context kept | Sticky breadcrumbs, a visible back path, deep-linkable URLs (state in search params), and indented levels (`--level-indent: 24px`) |
| **Live ops** (POS, check-in, capacity) | Real-Time Monitoring | Status dot with a 2s pulse (`--live-indicator: #22C55E`), connection/refresh indicator, critical alerts first, toast duration 5s, offline fallback |
| **Storefront / marketing** | Hero + Features + CTA | CTA above the fold. These are the only pages where the engine's landing pattern applies. |

### 3.2a Page rhythm, header, empty states (tCrm pattern)

- **Rhythm.** Page children are stacked with `gap-4` on phones and `gap-6` from `md` (the console `<main>` does this; `Container` gives the same inside a narrower column). Forms: `grid gap-4`, field `gap-1.5`.
- **Page header.** `PageTitle`: optional back link (derived from `back` or `breadcrumbs`; the console header already prints the full trail, so the page shows only one step up), `h1` (22px / 600), `status` badges next to it, one-line `description`, `actions` right-aligned (full-width row on phones).

  ```tsx
  <PageTitle title="Bookings" description="…" actions={canWrite && <Button asChild>…</Button>} />
  <KpiGrid cols={3}> <KpiTile label="Matching" value={n} icon={<CreditCard />} /> … </KpiGrid>
  <FilterBar …/>
  <SectionCard flush> <DataTable … /> <LinkPagination … /> </SectionCard>
  ```
- **Empty states.** `EmptyState variant="hero"` (dashed frame, whole page empty), `"panel"` (muted box, one section) or the default `"inline"` (inside a table card). Always say what is empty and what to do; add an `action` when the user can fix it.
- **Notices.** Page-level messages use `Notice` (tone + optional title and action), never a bare `<p>` in colour.

### 3.2b Compact data tables (tCrm DataTable, "lite")

The template's engine (server/client modes, column picker, memory, export) is **not** built. tBook pages keep their state in the URL and use `DataTable`: shadcn `Table`, 36px rows by default, sticky header with `maxHeight`, sortable headers as links (`sort={{ state, hrefFor }}`, helpers in `lib/table-sort.ts`), an `empty` slot, a horizontal scroll wrapper, and `mobileCards` to turn rows into cards below `md`. Search, filters, paging and sorting live in the query string so every view is linkable and the back button works. A KPI tile that links to a list uses the same query params (`href="/admin/bookings?status=pending"`).

### 3.2c Print and screen export

`globals.css` has an `@media print` block: sidebar, header and buttons hidden, scroll containers opened, cards and rows kept whole, table headers repeated, always light colours. `data-print="hide"` drops an element; `data-export="skip"` is reserved. `KpiTile` already writes `data-export-label` / `data-export-value` so a future "export this screen" (the template's header export button, Excel + print) can read headings, `dl` pairs and tables without per-page code. Use semantic HTML (`h2` section titles, `dl` pairs, real tables) to stay export-ready.

### 3.3 Breakpoints

Verify layouts at **375 / 768 / 1024 / 1440px**. Below `md`, the sidebar becomes a Sheet (shadcn does this automatically), and tables either scroll horizontally or collapse to card rows (`DataTable mobileCards`). Pages must never scroll horizontally. Mobile rules: KPI grid is 2 columns, `PageTitle` actions wrap under the title, `FilterBar` stacks to one column and hides secondary fields under "More filters", touch targets are at least 36px (use `density="comfortable"` or `"touch"` for door and counter screens), inputs are 16px.

---

## 4. Components (shadcn mapping)

| Need | Use | Engine rule |
|---|---|---|
| Navigation | `Sidebar*` | Use Sidebar instead of a custom `div.fixed` |
| Tabular data | `Table*` | Use Table instead of a grid of divs |
| Scaffolding new screens | `npx shadcn@latest add dashboard-01` (adapt it) | Start from blocks |
| Feedback | Inline `<Notice>` (shadcn Alert) inside the form that triggered it. Add `sonner` `<Toaster />` to the layout only once there is non-form feedback to show. | Engine rule: Toaster in layout, never per page |
| Async content | `Skeleton` with fixed height | Avoid layout shift (severity High) |
| Command palette | `Command` (cmdk), opened with ⌘K | — |
| Status | `Badge` variants: success, warning, danger, info, note, neutral → tone tokens (see 1.3) | — |

**Component specs (adjusted from the engine):**

- **Buttons:** shadcn sizes (`h-9` default, `h-8` sm in toolbars and tables). Radius `--radius` (10px, `rounded-md` = 8px). Weight 500–600. Transition colours over 150–200ms. Primary uses `bg-primary`. Secondary is `variant="outline"`, with a 1px border, not the engine's 2px.
- **Cards:** `bg-card border rounded-lg` with a soft shadow (`shadow-sm`). Radius is 12px (`rounded-xl`) for dashboard cards. Hover lift only if the whole card is a link.
- **Inputs:** 1px `border-input`. On focus, `ring-[3px] ring-ring/20` with the border set to `ring`. Mobile font size at least 16px.
- **Modals:** overlay `bg-black/50 backdrop-blur-[4px]`. This is the only blur in the console. Radius 16px, max width about 500px for forms.
- **Shadows:** sm `0 1px 2px rgb(0 0 0/.05)`, md `0 4px 6px rgb(0 0 0/.1)` for popovers and dropdowns, lg `0 10px 15px rgb(0 0 0/.1)` for dialogs. Static cards use sm or a border only.

**Spacing scale** (engine): 4 · 8 · 16 · 24 · 32 · 48 · 64px. In Tailwind: `1 · 2 · 4 · 6 · 8 · 12 · 16`. Use only these steps.

---

### App building blocks (`apps/web/src/components/`)

Build pages from these plus `components/ui/*`. Don't use raw HTML controls or one-off CSS classes. Each file documents its props in the top comment.

| Component | Use |
|---|---|
| `PageTitle` | Page header: `title`, `description`, `status`, `actions`, `back`, `breadcrumbs` |
| `Container` | Page wrapper rhythm and width: `width` "wide" / "default" / "narrow" |
| `KpiTile`, `KpiGrid` | Headline number: `label`, `value`, `hint`, `tone`, `icon`, `href`. `KpiGrid cols` 2-6 |
| `Stat`, `StatGrid` | Original KPI API, now thin wrappers over `KpiTile` / `KpiGrid` |
| `Panel` | Dashboard card with optional "All" link (`href`, `hrefLabel`), `actions`, `flush`, `footer` |
| `SectionCard` | Titled card: `title`, `description`, `icon`, `actions`, `flush`, `footer`, `id`. The header is a tinted band (`--card-header`, `<CardHeader band>`) so stacked cards stay apart (tCrm 1.1.0) |
| `DataTable` | Compact table: `columns`, `rows`, `rowKey`, `sort`, `density`, `maxHeight`, `mobileCards`, `empty`, `rowClassName` |
| `FilterBar` | GET-form filter strip with "More filters", Apply / Clear |
| `EmptyState` | `title`, `hint`, `icon`, `action`, `variant` inline / panel / hero |
| `Notice` | Inline message: `tone` info / success / warning / danger / note, `title`, `action` |
| `AuthShell` | Frame for the sign-in screens |
| `ThemeToggle` | Light / Dark / System switch for the header (`next-themes`; the `ThemeProvider` is in the root layout) |
| `LinkPagination` | URL-driven paging |
| `DescriptionList` | Label/value detail rows |
| `FormField`, `SearchSelect`, `SearchMultiSelect`, `CheckboxField` | Form rows that submit through FormData. `SearchSelect` is every choice list: always searchable, native-select props (`NativeSelect` is its old name); no raw `<select>` (`npm run verify:native-select`) |
| `lib/status-tones.ts` | The only place a status picks its colour |
| `lib/table-sort.ts` | `parseSort`, `nextSortDir`, `hrefWithParams`, `sortRows` for URL-driven sorting |

## 5. Anti-patterns (do not)

- Glassmorphism or backdrop blur on surfaces holding data
- Excessive animation. Motion is limited to 150–300ms state transitions, plus the live pulse
- Dark mode forced by default
- Emojis as icons. Use **Lucide** only (already configured)
- Clickable elements without `cursor-pointer`
- Hover effects that shift layout (scale or translate inside dense lists)
- Text below 4.5:1 contrast. Watch `text-muted-foreground` on tinted surfaces
- Instant state changes with no transition
- Focus states that are hidden. Keep the shadcn `focus-visible:ring`
- Fonts loaded through a `<link>` or `@import` to Google
- Status colours reused as chart series colours
- A status or tone picking its own colour in a page (go through `lib/status-tones.ts`)
- A hand-built `<Table>` list when `DataTable` fits; a hand-built KPI card instead of `KpiTile`

## 6. Pre-delivery checklist

- [ ] Only semantic classes and tokens, no raw hex in components
- [ ] Lucide icons only, no emoji
- [ ] `cursor-pointer` and hover transitions (150–300ms) on every clickable element
- [ ] Contrast of at least 4.5:1 in both light and dark
- [ ] Visible keyboard focus. `prefers-reduced-motion` turns off the pulse and transitions
- [ ] Skeletons for every async region. No content popping in
- [ ] Tables: `DataTable` (sortable headers where the page has URL state, empty state, sideways scroll or `mobileCards` on phones)
- [ ] Page opens with `PageTitle`, then a KPI row if the page has headline numbers, then filters, then the table
- [ ] Prints cleanly (no chrome, light colours)
- [ ] Checked at 375 / 768 / 1024 / 1440px. No horizontal page scroll
- [ ] Numbers use `tabular-nums`. Codes and IDs use `font-mono`

---

## Sources

Commands run with the `ui-ux-pro-max` skill (copy at `../tdarts_release/.cursor/skills/ui-ux-pro-max`):

```bash
S=../tdarts_release/.cursor/skills/ui-ux-pro-max/scripts
python3 $S/search.py "modern B2B operational SaaS dashboard" --design-system -p tbook
python3 $S/search.py "data-dense dashboard enterprise minimal"   -d style      -n 3
python3 $S/search.py "B2B SaaS operations admin dashboard"       -d product    -n 3
python3 $S/search.py "dashboard data dense tabular numbers"      -d typography -n 3
python3 $S/search.py "B2B SaaS dashboard professional"           -d color      -n 3
python3 $S/search.py "dashboard layout sidebar data table"       --stack shadcn -n 5
python3 $S/search.py "dashboard layout font performance"         --stack nextjs -n 4
```

The 2026-11 revision follows the tCrm template (`~/programing/tCrm-templete`, read-only reference): `docs/06-design-tokenek.md` (tones, chart palette, rhythm, print), `docs/07-datatable.md` (table behaviour, URL state), `docs/08-ui-komponensek.md` (`KpiTile`, `Panel`, `Container`, screen export).

Page overrides go in `design-system/pages/<page>.md`, generated with `--persist --page <name>` or written by hand.
