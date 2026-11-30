# Collision sparks

Metal scraping the road, walls, map objects and other cars throws sparks
([spark-cue.ts](../src/engine/spark-cue.ts), [collision-sparks.ts](../src/render/collision-sparks.ts)).

## Where they come from

`Vehicle3D` records a spark cue at each contact on the first contact iteration of a physics tick:
chassis corners on the terrain (the body scraping the road), map walls, map body contacts, the test
obstacle and car-to-car hits. Friction against the road sparks too:

- loose rigid parts (a torn-off hood, door or bumper) at each shape point touching the terrain,
  with the point's own velocity;
- deformable panels after each solver step, at the node sliding fastest over the ground
  (`DeformablePanel.groundSlide`): a bumper hanging from one mount and dragging, or a loose panel
  still deforming. The normal is taken as straight up.

The chassis box never crumples, so after a frontal crash its corners stick out ahead of the crushed
bumper. Every cue from a chassis-box contact (corners, walls, map bodies, the obstacle, other cars) is therefore moved to the nearest node of an attached deformable panel, and dropped
when no node is within 0.6 m (no metal there). A car without deformable panels keeps the box point.

A cue holds the contact point, the surface normal, the contact point's
velocity along the surface (the slide) and the closing speed. Hits spark from 3 m/s closing speed,
scrapes from 4 m/s sliding; per physics frame only the six strongest cues are kept. Cues travel
with the physics worker state, and the viewer emits each physics frame's cues once
(`advanceVersion`), however often that frame is drawn. Panel-on-panel contacts, wheel rims and
traffic cars hitting each other do not spark yet.

## How they look

- A hit bursts 6 sparks per m/s of closing speed past the threshold, independent of frame time; a
  scrape streams 40 sparks per second per m/s of slide past its threshold. At most 60 per cue per
  frame and 1500 alive; when full, new sparks replace random old ones.
- Scrapes throw a low, tight fan along the slide; hits spray out of the surface.
- Sparks fall (gravity, drag), bounce off the map terrain with 35% restitution and 60% ground
  friction, and lose 20% of their remaining life per bounce. Lifetimes are 0.25–0.9 s.
- Each spark is a streak covering its last 22 ms of travel (at most 0.7 m), hot white-yellow at the
  head cooling through orange to dull red. Colours go up to 6× white in linear light, so the
  optional bloom ([post-processing](post-processing.md)) makes them glow; without it they clamp to
  white and orange.

All of it is one additive `LineSegments` draw with CPU-simulated fixed arrays; lines are one
pixel wide.
