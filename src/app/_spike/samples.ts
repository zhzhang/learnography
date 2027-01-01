import type { MathInputMode } from "@/lib/typst-source";

export type Sample = { label: string; mode: MathInputMode; value: string };

export const FRACTION: Sample = {
  label: "Fraction with a sum",
  mode: "formula",
  value: "(sum_(k=1)^n k) / n",
};

export const INNER_PRODUCT: Sample = {
  label: "Hilbert space inner product",
  mode: "formula",
  value:
    "chevron.l f, g chevron.r_(L^2) = integral_0^1 f(x) overline(g(x)) dif x",
};

export const INDUCTION: Sample = {
  label: "Induction proof",
  mode: "proof",
  value: `*Claim.* For every integer $n >= 1$, $sum_(k=1)^n k = (n(n+1))/2$.

*Base case.* For $n = 1$, both sides equal $1$.

*Inductive step.* Assume the claim holds for some $m >= 1$. Then
$ sum_(k=1)^(m+1) k &= (m(m+1))/2 + (m+1) \\
  &= ((m+1)(m+2))/2, $
which is the claim for $m + 1$. By induction, it holds for all $n >= 1$.`,
};

export const INVALID: Sample = {
  label: "Invalid input",
  mode: "proof",
  value: "This line is fine.\n\nThis one is not: $ frac(1, $",
};

export const SAMPLES = [FRACTION, INNER_PRODUCT, INDUCTION, INVALID];
