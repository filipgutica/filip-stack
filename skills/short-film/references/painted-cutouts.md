# Painted cut-outs

Use this when code moves painted people, animals or props over a painted place.

## Keep every piece stiff

**Rubber stretch** is a painting pulled like a rubber sheet to fake movement: a hand, sleeve or comb grows longer, thinner or bent while it moves. Animators call it mesh or puppet warp distortion. Viewers notice it even in a nod or a breath.

Move, turn about a joint or evenly scale each piece, like stiff card. For each action pick the first source that fits.

1. **Cut-out piece.** A whole limb with the prop it holds, on its own layer. Keep the prop separate if it leaves the hand. The body is complete behind it. The limb runs on under the clothing at the joint so a small turn opens no gap.
2. **New drawing.** Paint the pose before, the pose at contact and the pose after. Cut between camera angles at the contact. In one held view, a few in-between drawings jump unless feet, hem and everything at rest share the same pixels.
3. **Hold.** Keep the drawing still until the missing piece is painted.

Bend only what is soft in life and named in the shot notes, such as leaves, a skirt hem or talking lips. In a speaking close-up, the fitted rig in [Illustrated dialogue](illustrated-dialogue.md) moves the jaw, lips, cheeks and lids. List those as soft layers too.

## Order layers that fit together

- Get the look of each new person and place approved as a finished picture before ordering its layers.
- Paint each place empty. Put every mover on its own sheet, whole, including what furniture or another person hides. Paint what passes in front as a separate layer.
- Keep one canvas and origin per shot. For a blink or an expression, change only the eyes, brows or mouth and compare the other pixels with the base.
- Ask for pivots, soles, grips and face rectangles as coordinates. Test each limb at both ends of its turn, over the real background.
- Exception: two figures that touch share one drawing.
- Use one painting of a prop in the hand, in the air and on the ground.
- Give the painter the approved sheet as the size model. State a small prop's width against the person's height.

## Measure and review

Sample every drawn layer on every frame. From its full on-screen transform, including parents and skew, or from each mesh cell if it has one, compare the longest and shortest stretch in any direction. These are the singular values of the 2×2 part. `scaleX` and `scaleY` miss skew. Equal values mean a stiff piece. Fail the render when a person, animal or prop differs by more than 0.1 percent. List the soft layers with their own limits. Fix a failing piece at its source and keep the limit.

The measurement cannot see a badly chosen drawing. Ask the reviewer for a yes or no on rubber stretch in each shot. Have them compare the length and outline of hands, arms, faces and props between the first and last frame of each movement, then check each change of drawing for a jump. When two drawings jump, cut to the settled pose from another framing before ordering more art.
