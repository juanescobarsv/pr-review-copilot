import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { MarkdownBoundary } from "./markdown-boundary";
import { revealHidden } from "./reveal-hidden";

/** Returns a normalized https://github.com URL, or null for anything else. */
export function safeGithubHref(href: string | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== "https:") return null;
    if (url.username !== "" || url.password !== "" || url.port !== "") return null;
    if (url.hostname !== "github.com") return null;
    return url.toString();
  } catch {
    return null;
  }
}

const ALLOWED = ["p", "em", "strong", "code", "pre", "ul", "ol", "li", "a", "blockquote", "br"];

const MAX_DEPTH = 12;
const MAX_NODES = 2000;
/** Bodies are at most 4,000 chars by schema; this bounds anything that bypassed parsing. */
const MAX_SOURCE_CHARS = 20_000;

interface MdNode {
  type: string;
  children?: MdNode[];
}

/**
 * Remark plugin: measures the PARSED tree (iteratively, explicit stack) and, when it is too
 * deep or too large, replaces it with one paragraph holding the raw text so rendering is flat.
 */
export function remarkFlattenDeep() {
  return (tree: MdNode, file: { value: unknown }) => {
    let nodes = 0;
    let deepest = 0;
    let tooBig = false;
    const stack: Array<[MdNode, number]> = [[tree, 1]];
    while (stack.length > 0) {
      const [node, depth] = stack.pop() as [MdNode, number];
      nodes++;
      if (depth > deepest) deepest = depth;
      if (deepest > MAX_DEPTH || nodes > MAX_NODES) {
        tooBig = true;
        break;
      }
      for (const child of node.children ?? []) stack.push([child, depth + 1]);
    }
    if (tooBig) {
      tree.children = [
        { type: "paragraph", children: [{ type: "text", value: String(file.value) } as MdNode] },
      ];
    }
  };
}

const LEADER = /^(?:[ \t]{1,2}|>|[-*+][ \t]|\d{1,9}[.)][ \t])/;

/**
 * Cheap pre-parse guard (the parser itself is quadratic on deep containers). No fence
 * exemption: it must not depend on re-implementing CommonMark. Code indented beyond about
 * 24 columns therefore shows as plain text. The tree check below stays the authority.
 */
function looksTooNested(src: string): boolean {
  let delims = 0;
  for (const line of src.split("\n")) {
    let rest = line;
    for (let depth = 0; ; depth++) {
      const m = LEADER.exec(rest);
      if (!m) break;
      if (depth >= MAX_DEPTH) return true;
      rest = rest.slice(m[0].length);
    }
    for (const ch of line) if (ch === "*" || ch === "_" || ch === "[" || ch === "(") delims++;
    if (delims > MAX_NODES / 2) return true;
  }
  return false;
}

/** `\r\n?` is a line ending in CommonMark; normalize it before parsing. */
function normalize(src: string): string {
  return src.replace(/\r\n?/g, "\n").slice(0, MAX_SOURCE_CHARS);
}

const components: Components = {
  a({ href, children }) {
    const safe = safeGithubHref(href);
    if (safe === null) return <span>{children}</span>;
    return (
      <a
        href={safe}
        target="_blank"
        rel="noopener noreferrer"
        className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        {children}
      </a>
    );
  },
  code({ children, className }) {
    return (
      <code
        className={`rounded bg-black/10 px-1 py-0.5 font-mono text-[0.9em] dark:bg-white/15 ${className ?? ""}`}
      >
        {children}
      </code>
    );
  },
  pre({ children }) {
    return (
      <pre className="my-2 overflow-x-auto rounded bg-black/10 p-2 text-xs dark:bg-white/10">
        {children}
      </pre>
    );
  },
  p({ children }) {
    return <p className="my-1 whitespace-pre-wrap break-words">{children}</p>;
  },
};

function Plain({ text }: { text: string }) {
  return <p className="my-1 whitespace-pre-wrap break-words text-sm">{text}</p>;
}

/**
 * Renders untrusted markdown. No rehype-raw (HTML is dropped), a fixed element set
 * (no headings, tables or images), only https://github.com links as anchors, hidden
 * characters made visible, and over-deep or over-large parsed trees flattened to plain text.
 */
function SafeMarkdownImpl({ children }: { children: string }) {
  const text = revealHidden(normalize(children));
  if (looksTooNested(text)) return <Plain text={text} />;
  return (
    <div className="text-sm leading-relaxed">
      <MarkdownBoundary fallback={<Plain text={text} />}>
        <ReactMarkdown
          remarkPlugins={[remarkFlattenDeep]}
          components={components}
          allowedElements={ALLOWED}
          unwrapDisallowed
          skipHtml
        >
          {text}
        </ReactMarkdown>
      </MarkdownBoundary>
    </div>
  );
}

/** Memoized: a selection change must not re-parse every unchanged body. */
export const SafeMarkdown = memo(SafeMarkdownImpl);
