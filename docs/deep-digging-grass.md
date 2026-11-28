# Digging to the base of the model, water that cannot be broken, grass, hammering in flight

## Digging down to the base of the model
Each blow still breaks the near block struck by one terrain step (2.5 m), but a block can now be broken all the way
down to the base of the model (`manifest.grid.origin.elevation`, kept as `Grid.base`), never through it.
`canDigDeeper` in `world/blocks.ts` decides it; at the base the student is told «Llegaste a la base del modelo».
`Grid.dug` is now a `Uint16Array`, so a block can hold hundreds of steps (in Quebrada Los Litres, 150 from the
surface to the base). Hand-made grids without a base keep the old limit of four steps (`MAX_DIG_STEPS`).
To dig deep, stand in the hole and strike the floor under your feet.

## Water cannot be broken
A blow on a stream or river cell (`Grid.river`) breaks nothing: «Eso es agua: no se puede picar».

## Grass at medium difficulty
At medium, some sectors of soil (patches of 8 to 16 cells, ragged at the edges; about a fifth of the soil) are
drawn as bright green grass (`grassPatches`, `GRASS_COLOUR`, `Grid.grass`). Only the look changes: the cover is
still soil for the hammer, the lens and walking. Never on rock, other cover or water.

## Hammering while flying
The hammer no longer asks to land. What counts is the straight-line distance from the middle of the body to the
point struck (`HAMMER_REACH_M` = 8 m, about 7.7 m across flat ground on foot): flying low beside a slope or just
above the ground, the student can break blocks and use the lens. From high up the message says to come down or
closer.

## Checks
- `npm test`: new tests for digging to the base, the old limit without a base, and the grass patches.
- e2e `aim` and `walk` pass. A browser check broke one block 150 steps down to the base, refused water, and broke a
  block flying 4 m above the ground.
