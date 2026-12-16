# SHAP Design Review

## Design direction

SHAP uses a warm editorial working surface, precise hierarchy, purposeful density and distinct task spaces. It deliberately avoids the generic dark-glass AI dashboard pattern.

## Brand color roles

- **Primary Indigo `#5752DC`:** core product identity, global navigation selection and primary application actions.
- **Prominence Signal Teal `#087F8C`:** a genuinely prominent secondary brand color for Creative Studio, creative-mode selection, image generation, creative progress and agent execution.
- **Coral:** sparse expressive creative accent.
- **Soft mint:** success/readiness surfaces.
- **Lime:** highly selective accent, not a general UI color.
- **Warm white, white surfaces and ink/navy text:** base canvas and readable hierarchy.

Signal teal is not a tiny decorative highlight. It has a consistent semantic role in the application's most action-oriented creative and agent workflows. Indigo remains the global brand/action anchor. Measured contrast: `#087F8C` on white is approximately 4.75:1; darker `#066A73` on white is approximately 6.33:1. Use ink text on pale teal surfaces.

## Impeccable-informed review and applied design rules

- `shape`: Chat, Creative Studio, Agents, Library, Sentinel and Settings remain distinct task spaces.
- `critique`: functionality is prioritized over decorative dashboards; incomplete backend services must be visible as unavailable rather than implied ready.
- `typeset`: maintain a strong editorial heading hierarchy and readable interface labels.
- `layout`: use consistent spacing rhythm, stable responsive columns and clear reading widths.
- `colorize`: preserve the Indigo/Teal semantic distinction; status colors are not brand decoration.
- `distill`: avoid unnecessary gradients, glass effects, redundant cards and repetitive pill components.
- `bolder`: give teal enough surface area in Creative Studio and agent mission states to become recognizable.
- `animate`: use motion only to communicate transitions, loading and execution progress; honor reduced motion.
- `adapt`: design for narrow mobile screens, tablets and desktop workspaces.
- `harden`: distinguish missing credentials, invalid credentials, provider failure, database unavailability and queue setup.
- `polish`: inspect keyboard focus, empty/error states, controls and responsive spacing after dependencies install.

## Capability honesty

The app currently has a real Chat API adapter, Image API adapter, private Vercel Blob persistence, optional audio routes, SQL-backed agent versions and a durable queue-based agent execution runtime. Vercel Queue provisioning, remote SQL access, provider credential validity and live end-to-end operations require real Preview deployment tests.

Workspace administration, invitations, basic audit/usage reads and approval decision endpoints have SQL-backed routes. Sentinel policy authoring/evaluation and external dispatch are not fully implemented; video/3D integrations and full browser-based visual QA remain incomplete.

## Visual QA status

A full browser-based screenshot review has not been completed in this environment because project dependencies have not been installed and there is no live browser deployment. Run the app locally or in Vercel Preview and inspect mobile, tablet and desktop layouts before production release.
