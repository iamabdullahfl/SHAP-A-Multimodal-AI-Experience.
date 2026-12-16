# SHAP design system

## Design direction: considered instrument
SHAP should feel like a capable creative and technical instrument: editorial, precise, welcoming, and quietly expressive. Avoid the black glass “AI dashboard” trope. The interface uses a warm near-white canvas, ink/navy text, vivid indigo for the core action system, and a new high-prominence **signal teal** for creation, active execution, and selected high-value workflows. Coral adds creative warmth, soft mint marks safe/ready states, and lime is reserved for tiny moments of emphasis. The teal is intentionally a second strong brand color—not a decorative accent—and must be applied consistently without competing with indigo.

## Design principles
- Make hierarchy through typography, spacing, and surface contrast before adding decoration.
- Each screen has one clear primary action.
- Use visible system state: connected, waiting, failed, needs approval, or preview-only.
- Never use fabricated numbers or fake activity to make an empty workspace feel populated.
- Keep forms compact, labels explicit, and helper text close to the decision it explains.
- Use full-width working areas for chat and creative tools; avoid deeply nested cards.
- Provide real empty, loading, success, and error states.
- Keyboard focus must be visible; reduced-motion preferences are respected.
- Responsive layouts must preserve essential actions on narrow screens.

## Typography
- UI: Manrope with system fallbacks.
- Editorial emphasis: Newsreader with Georgia fallback.
- Metadata and technical labels: DM Mono with Consolas fallback.
- Large headings use compact tracking, not oversized all-caps.

## Color tokens
- Canvas: `#F5F6F9`
- Surface: `#FFFFFF`
- Primary ink: `#20243A`
- Secondary ink: `#4F556B`
- Muted: `#85899A`
- Line: `#E6E7EE`
- Indigo: `#5752DC`
- Indigo pale: `#EFEFFF`
- Coral: `#E78E78`
- Coral pale: `#FFF0EB`
- Mint: `#CCEFDC`
- Mint ink: `#246448`
- Signal teal (new prominence color): `#087F8C`
- Signal teal strong: `#066A73`
- Signal teal pale: `#E4F5F4`
- Signal teal border: `#C9E7E5`
- Lime accent: `#E3F48B`

## Color hierarchy and usage
- **Indigo** remains the primary brand/action color for standard actions, navigation, links, and the core SHAP identity.
- **Signal teal** is the second prominent brand color. Use it for the Creative Studio active navigation state, selected creative modes, image/audio generation actions, mission execution actions, and important selected/work-in-progress states.
- **Coral** remains a supporting creative accent for warm creative surfaces and secondary illustrations, never as a second primary button color.
- **Mint** communicates successful, safe, or ready states; do not use it to decorate unrelated content.
- **Lime** is a restrained micro-accent, mainly for the dark hero/orbit artwork.
- White text on signal teal must use `#087F8C` or a darker shade; keep the strong text contrast at or above WCAG AA. Pale teal surfaces use ink text, not white.
- Do not create gradients between indigo and teal. Prefer crisp solid surfaces, fine borders, and small color blocks.

## Spatial system
Use a 4px base rhythm. Common spacing steps: 4, 8, 12, 16, 20, 24, 32, 40. Main panel radius is 17px; controls use 8–10px. Avoid putting a card inside another card unless the nested region has a distinct interaction model.

## Motion
- Controls: 150–180ms ease transitions.
- Panels and toasts: 180–220ms, small distance only.
- No ambient animation that competes with work.
- Always honor `prefers-reduced-motion`.

## Anti-patterns to avoid
- Generic purple-to-blue gradients and glassmorphism.
- The same rounded icon tile above every title.
- Fake charts, fabricated metrics, or demo records presented as real data.
- Empty cards with no user task or information value.
- Disabled controls without explanation.
- Provider keys in browser storage or client-exposed environment variables.
- Buttons that merely animate but do not perform their stated action.

## Design review acceptance
A design review must verify that signal teal is visible enough to establish prominence but not so frequent that it becomes a competing primary system. On desktop and mobile, at least one key action and one active/selected state should use signal teal within the Creative Studio and agent-execution flows. The same token must be used across buttons, tabs, icons, progress indicators, and focus/hover states instead of hardcoded near-duplicates.

## Impeccable review vocabulary
Use the Impeccable workflow when iterating: `shape`, `critique`, `audit`, `typeset`, `layout`, `colorize`, `distill`, `bolder`, `quieter`, `animate`, `delight`, `adapt`, `harden`, `onboard`, `optimize`, and `polish`. Review one surface at a time, then inspect the responsive and error states.
