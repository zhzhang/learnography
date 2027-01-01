import "katex/dist/katex.min.css";
import katex from "katex";
import { isValidElement } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkMath from "remark-math";
import { LessonVisual } from "@/components/visuals/LessonVisual";

// remark-math marks formulas as code. rehype-katex would render them with its
// own older KaTeX, which can differ from the one that validate.ts checks with.
const components: Components = {
  code({ className, children }) {
    if (className?.includes("language-visual")) {
      return <LessonVisual json={String(children).replace(/\n$/, "")} />;
    }
    if (!className?.includes("language-math")) {
      return <code className={className}>{children}</code>;
    }
    const html = katex.renderToString(String(children), {
      displayMode: className.includes("math-display"),
      throwOnError: false,
      strict: false,
    });
    return <span dangerouslySetInnerHTML={{ __html: html }} />;
  },
  pre({ children }) {
    const isMath =
      isValidElement<{ className?: string }>(children) &&
      children.props.className?.includes("math-display");
    const isVisual =
      isValidElement<{ className?: string }>(children) &&
      children.props.className?.includes("language-visual");
    if (isVisual) {
      return <>{children}</>;
    }
    return isMath ? <div>{children}</div> : <pre>{children}</pre>;
  },
};

/** Renders model output: Markdown with LaTeX math. Raw HTML stays text. */
export function RichText({ children }: { children: string }) {
  return (
    <Markdown remarkPlugins={[remarkMath]} components={components}>
      {children}
    </Markdown>
  );
}

/** RichText with the spacing of a text, for more than one paragraph. */
export function RichTextBlock({ children }: { children: string }) {
  return (
    <div className="rich-text">
      <RichText>{children}</RichText>
    </div>
  );
}
