import type { ReactNode } from "react";

/**
 * Shows the assistant's reply with the little formatting it uses: **bold**, bullet
 * and numbered lists, and short headings. Everything is built as React elements,
 * never as HTML, so nothing in a reply can inject markup.
 */

type Block =
  | { kind: "paragraph"; lines: string[] }
  | { kind: "bullets"; items: string[] }
  | { kind: "numbers"; items: string[] };

const BULLET = /^\s*[-*•]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    if (line.trim() === "") {
      blocks.push({ kind: "paragraph", lines: [] }); // a blank line ends the current block
      continue;
    }
    const bullet = BULLET.exec(line);
    const number = NUMBER.exec(line);
    const last = blocks[blocks.length - 1];
    if (bullet) {
      if (last?.kind === "bullets") last.items.push(bullet[1]);
      else blocks.push({ kind: "bullets", items: [bullet[1]] });
    } else if (number) {
      if (last?.kind === "numbers") last.items.push(number[1]);
      else blocks.push({ kind: "numbers", items: [number[1]] });
    } else {
      const heading = HEADING.exec(line);
      const content = heading ? `**${heading[1]}**` : line;
      if (last?.kind === "paragraph" && last.lines.length > 0) last.lines.push(content);
      else blocks.push({ kind: "paragraph", lines: [content] });
    }
  }
  return blocks.filter((b) => (b.kind === "paragraph" ? b.lines.length > 0 : true));
}

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : part
  );
}

export function ChatText({ text }: { text: string }) {
  return (
    <div className="space-y-2">
      {parseBlocks(text).map((block, i) => {
        if (block.kind === "bullets") {
          return (
            <ul key={i} className="list-disc space-y-0.5 pl-4">
              {block.items.map((item, j) => (
                <li key={j}>{inline(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "numbers") {
          return (
            <ol key={i} className="list-decimal space-y-0.5 pl-4">
              {block.items.map((item, j) => (
                <li key={j}>{inline(item)}</li>
              ))}
            </ol>
          );
        }
        return (
          <p key={i}>
            {block.lines.map((line, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {inline(line)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
