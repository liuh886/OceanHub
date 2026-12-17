> Capability Router Protocol
> This file is a long-lived project state file.
> Do not rewrite this file wholesale.
> Only append new entries or edit explicitly conflicting fields after user confirmation.
> If a request conflicts with existing content, surface the conflict first.

# OceanHub Project Design

## Decision Log

### 2026-06-07: PPT Slide Library Strategy
*   **Core Strategy**: Shift from a static, long-form PPT to a modular "Slide Library" (Lego-style assembly).
*   **Storage**: All slide materials will be stored under `Slide_Library/`.
*   **Slide Architecture**: 
    *   One slide = One concept.
    *   Files are named as `[Module_ID]_[Concept].md` (e.g., `A1_Monopoly.md`).
*   **Content Generation Rules (For Agents)**:
    1.  **Title**: Must be an actionable viewpoint, not just a noun.
    2.  **Core 'Why'**: One sentence addressing the core pain point.
    3.  **Bullet Points**: Maximum 3 points in bilingual format (CN/EN).
    4.  **Speaker Notes**: Background strategies or facts not meant for the slide itself.
    5.  **Visual Suggestion**: Guidance for visual representation and layout.
*   **Assembly Workflow**: Identify target audience -> Extract storyline logic -> Combine markdown pages -> Inject into unified OceanHub `.pptx` template.
