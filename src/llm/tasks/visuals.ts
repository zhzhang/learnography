const FENCE = "```";

/**
 * How a card refers to a visual that the app draws. The kinds and their fields
 * must match what the app can render, so change both together.
 */
export const VISUAL_FORMAT = `Visuals:
- A card body can hold an interactive visual: a fenced code block with the language "visual" and one JSON object. The app draws it in that place, and the learner can move its controls. The learner never sees the JSON. For example:

${FENCE}visual
{"kind":"wave-sum","title":"Three waves of a square wave","alt":"Three sine waves and their sum, which comes close to a square wave.","waves":[{"amplitude":1.273,"frequency":1,"phase":-1.571},{"amplitude":0.424,"frequency":3,"phase":-1.571},{"amplitude":0.255,"frequency":5,"phase":-1.571}],"t":[0,2]}
${FENCE}

- Every visual has "kind", "title" and "alt". "alt" says in one sentence what it shows, for a learner who cannot see it. These are plain text, without formulas, dollar signs or backticks.
- Write valid JSON on one line, without spaces outside the strings. Put the fences on lines of their own, with an empty line before and after the block.
- An expression is a string such as "a*sin(2*x)+1". It can use numbers, pi, e, its variable, the names in "params", + - * / ^, parentheses, and sin, cos, tan, exp, log, sqrt and abs. log is the natural logarithm, and angles are in radians. A range is [min,max], in plain numbers.
- "params" is a list of sliders, each {"name":"a","min":0,"max":3,"value":1}. Use [] for none and at most two.

The kinds and their fields. There are no others:
- "function-plot": graphs of functions of x. "curves": [{"label":"...","expr":"..."}], "x": a range, "params". For how a graph changes with a parameter, or how two functions compare.
- "polar-plot": a curve given by its radius at the angle t. "r": an expression in t, "t": a range, "params". The learner moves the angle and sees the radius turn, with its horizontal and vertical components. For polar coordinates, the unit circle, rotation and complex numbers in polar form. A constant "r" gives one point on a circle.
- "wave-sum": waves and their sum. "waves": [{"amplitude":1,"frequency":1,"phase":0}], each amplitude*cos(2*pi*frequency*t+phase), and "t": a range. The learner switches the waves on one at a time and sees each wave, the sum, and the amplitudes by frequency. For Fourier series and transforms, superposition and filters.
- "vector-plot": arrows from the origin of the plane. "vectors": [{"label":"u","to":[2,1]}], "show": "components", "sum" or "projection" (of the first onto the second). The learner drags the tips. For vector addition, components, the dot product and orthogonality.
- "sequence-plot": the terms of a sequence. "term": an expression in n, "n": a range, "limit": a number or null. The learner changes the width of a band around the limit and sees which of the shown terms lie in it. For convergence and partial sums with a closed form.
- "chart": given values. "type": "bar", "line" or "scatter", "points": [[1,0.5]], "xLabel", "yLabel". The learner reads off each value. For data, and for a distribution with few values.`;

/** When an author uses a visual, and how. */
export const VISUAL_RULES = `Using visuals:
- Use a visual when watching something move, change or come apart teaches the idea better than a sentence: a geometric object, a quantity that depends on a parameter, a whole that is built from components, a limit, or a comparison of shapes. For such a concept, include at least one. In polar coordinates, the learner turns the radius and watches its two components. In a Fourier topic, they add one frequency at a time and watch the signal form.
- Use none when the idea is a logical condition, an algebraic step or an abstract structure, or when no kind shows it correctly. Never add one as decoration, and never bend a kind to a use that it does not fit.
- Use at most two in a lesson and one in a card, and none in the hook or the recap. Put each in the card whose point it makes.
- In the sentence before the block, say what to move and what to watch for. In the text after it, say what that shows. Refer to it as "the plot below" or "the plot above", only in the same card.
- Let a visual replace a description of the same picture, not repeat it. Its words count toward the limit.
- A visual is an example or an intuition, never a proof. Definitions, hypotheses and proofs must be complete in the text without it. It shows finitely many points, waves or terms, so say what it leaves out when that matters.
- Every number and expression in it must be right and must match the text around it. Choose ranges that show the point.`;
