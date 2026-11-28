# General vibe

## Overall aesthetic
- **Theme:** dark-first, true-black canvas; a calm zinc light theme that mirrors it.
- **Feel:** a precise instrument. Dense like a terminal, calm like a well-made IDE. Nothing decorative; every mark carries state.
- **Colour direction:** neutral greys do almost all the work. Colour appears only to mean something: amber = needs you, red = failed, green = added/succeeded, the provider's own brand colour on its logo. One restrained blue for the single primary action on a screen.

## References and what to take from each

### T3 Code
- Black canvas, white/8% borders, white/4% hover fills. No milky grey cards.
- Composer as a rounded, slightly raised surface with controls docked inside it.
- Provider logo rail in the model picker; work log that collapses tool calls into one line.

### Linear
- Sidebar density: 28–32px rows, small icons, tabular counts aligned right.
- Status communicated by a small glyph that changes shape (not just colour).
- Section headers as quiet small-caps-like labels, not bold titles.

### Raycast / ⌘K palettes
- Keyboard hint chips in a footer bar; grouped results with a quiet group label.
- One highlighted row with a solid fill, no outlines.

### Vercel dashboard
- Monospace for paths, ids and numbers; sans for prose.
- Hairline separators inside one container instead of stacked cards.

## What to avoid (the "AI slop" tells we have now)
- Every list wrapped in its own rounded bordered card.
- Generic grey dots for status that all look the same.
- Big empty canvas with content in a narrow centered column and nothing on the right.
- Labels like "Active 3" floating above boxes.
- Identical weight for everything; no hierarchy between the title, the meta and the action.
- Ghost "Settle" buttons repeated on every row competing with the content.

## Typography direction
- **UI and prose:** system sans (SF Pro on Mac) at 13px for UI, 14px for agent prose. Tight tracking on titles (−0.01em).
- **Data:** SF Mono / ui-monospace for paths, model ids, token counts, diffs, timestamps.
- Numbers use tabular figures everywhere they line up.
