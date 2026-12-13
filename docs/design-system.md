# Design system

Visual tokens live in `src/constants/theme.ts` (`THEME`) and are the single
source of truth for colours, typography, spacing, radii and shadows.

## Colours

| Token | Value | Usage |
| --- | --- | --- |
| `backgroundBlue` | `#04060C` | Page background (`ScreenBackground` + ambient glow) |
| `background` | `#09090F` | Deep background / nav |
| `card` | `#1A1F29` | Cards, stats boxes |
| `searchBar` / `searchBorder` | `#191C24` / `#262B36` | Search bar, inputs, sub-tab buttons |
| `primary` | `#FFFFFF` | Primary actions, active states |
| `textPrimary` / `textSecondary` / `textMuted` | `#FFFFFF` / `#9EA4B3` / `#7C8394` | Text hierarchy |
| `goldStar` | `#FFB800` | Ratings |
| `accentGreen` | `#10B981` | Positive indicators |

## Typography

Poppins (bundled in `assets/fonts/`): `bold`, `extrabold`, `medium`,
`regular`, `semibold` → `THEME.fonts.*`. Sizes: `h1` 24 → `small` 11.

## Layout

- Screen gutter: `THEME.spacing.screen` (22).
- Radii: `squircle` 18, `card` 16, hero 28, `full` 9999.
- Floating dock navigation sits above the bottom safe-area inset.

## Components

Reusable primitives are in `src/components/common/` (`ScreenBackground`,
`MediaPosterCard`, `SearchBar`, `FilterSquircle`, `Badge`, `PrimaryButton`,
`AvatarPlaceholder`, `AmbientGlow`) and exported via its `index.ts`.
