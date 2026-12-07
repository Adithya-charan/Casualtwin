# Design references

Patterns only. No brand names, logos, copy, screenshots or assets are reused. I could not browse these products from here, so this board is written from general knowledge of their published design principles, not from a fresh review of their live pages.

## Industrial digital twin and engineering software
| Reference | Patterns adopted | Where |
|---|---|---|
| NVIDIA Omniverse industrial twin demos | Physically lit factory scenes; calm UI floating over the 3D; one hero asset in context | `/twin` environment, landing hero |
| Siemens Insights Hub | Dense operator dashboards; consistent status semantics; engineering tone | `/app` Overview right rail |
| Bentley iTwin | Component inspection with layered data on the model; selection drives side panel | Inspection panel, graph-to-3D sync |
| AVEVA / PTC Vuforia | HMI alarm conventions; guided maintenance flows in AR/VR | Alarm banner, VR wrist panel |
| Palantir industrial pages | Credible, data-dense storytelling; claims tied to numbers | Landing metrics section |

## Product craft and landing pages
| Reference | Patterns adopted | Where |
|---|---|---|
| Linear | Typographic precision; restrained colour; micro-motion with purpose | Type scale, nav, buttons |
| Vercel | 12-column grid discipline; monochrome base with one accent | Landing layout, tokens |
| Stripe | Narrative sections built around live product visuals; annotated diagrams | Landing sections 3-9 |
| Apple product pages | Scroll-driven camera that reveals one idea per step | Landing camera rig |

## Standard
ISA-101 high-performance HMI: neutral at normal, colour only for abnormal conditions, alarm priority hierarchy (P1 red, P2 amber, P3 neutral). Applied to the whole app, the 3D machine materials and the alarm banner.

## Dependencies added (justification)
`@react-three/xr` and `@react-three/uikit` for WebXR and in-headset panels, as the brief allows. No GSAP, Lenis, router or UI kit: routing is a small `pushState` router in `src/design/router.ts`.
