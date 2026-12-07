# UI audit (v1) against the "looks AI-generated" checklist

Method: every route was opened in the in-app browser at 1440x900 and read through (screenshots plus page text). Playwright is not installed here, so there is no automated screenshot suite. Findings are what I saw, not a scored study.

| # | Problem (checklist item) | Where it shows up | Fix in v2 |
|---|---|---|---|
| 1 | Uniform rounded cards, same radius/padding/weight | Overview right rail (risk, confidence, decision are three equal `rounded-panel` boxes), Metrics, Post-mortem | One hero decision block; the rest become hairline-separated instrument rows; radius 6 px |
| 2 | No hierarchy / same visual weight | Metrics page: every KPI is the same size | Editorial layout: one lead figure at 64 px, supporting figures at 28 px, footnotes at 12 px |
| 3 | Default Tailwind look (`rounded-xl`, bluish-grey `surface`, shadows) | whole app; palette is blue-tinted greys (`#131A23`, `#1A2230`) | Neutral graphite palette (`#0A0C10`/`#111418`/`#1E242C`), flat surfaces, 1 px lines, no shadow stacks |
| 4 | Colour used decoratively | Many chips are tinted (success, warning) even in the healthy state; accent blue on nav, buttons and links | ISA-101 neutral-first: healthy state is grey; colour only for abnormal / meaning |
| 5 | Everything the same density | Sensor strip, graph page and what-if page all use the same spacing | Dense operator rail, spacious landing |
| 6 | Charts with library defaults | Recharts sparklines with default stroke widths, no event annotations | Hairline axes, mono ticks, direct annotation ("Fault injected 10:42") |
| 7 | 3D looks like a toy | Machine floats on a plain slab in a void, saturated copper/blue flat materials, no scale reference | Factory bay (floor, columns, trusses, rails), real scale (about 2.5 m), neutral steel materials, ACES tone mapping |
| 8 | Motion without meaning | Page fade-up on every route change | Motion only where it explains (signal along causal path, value change) |
| 9 | No landing page / story | App opens straight on the dashboard | Landing at `/` with a scroll-driven 3D story |
| 10 | No alarm semantics | Toasts for "Fault detected" / "Recommended" | ISA-101 alarm banner with priority, acknowledge and history |
| 11 | Hash routes only | `#/graph` | Path routes `/`, `/app/*`, `/twin` |
| 12 | Single bundle for everything | `App.tsx` imports Overview eagerly | Route-level code splitting; landing must not pull the dashboard |

Not found: emoji decoration, purple-blue gradients, buzzword copy or invented statistics. The existing numbers are all backend-driven.
