// Word export of a generated document. The HTML follows a frozen template
// (h1, .headline, .contact, h2, .job/.project with a header line, ul/li, p),
// so it maps onto Word paragraphs one to one: an editable .docx with the same
// fonts, sizes and A4 margins as the printed PDF, and real text an ATS reads.
// Loaded on demand: the docx library only ships when someone downloads.

import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  LevelFormat,
  Packer,
  Paragraph,
  Tab,
  TabStopType,
  TextRun,
  type ParagraphChild,
} from "docx";

const FONT = "Georgia";
const INK = "1A1A1A";
const ACCENT = "1A4D8F";
const MUTED = "444444";
// A4 with the template's 18mm x 20mm margins, in twips (1mm = 56.7).
const PAGE = { width: 11906, height: 16838 };
const MARGIN = { top: 1020, bottom: 1020, left: 1134, right: 1134 };
const TEXT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
/** docx sizes are half-points. */
const pt = (points: number) => Math.round(points * 2);

interface RunStyle {
  bold?: boolean;
  italics?: boolean;
  color?: string;
  size?: number;
  allCaps?: boolean;
}

const clean = (text: string) => text.replace(/\s+/g, " ");

/** Inline content of an element as runs: bold, italics and links carried through. */
function runs(node: Node, style: RunStyle = {}): ParagraphChild[] {
  const out: ParagraphChild[] = [];
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = clean(child.textContent ?? "");
      if (text) out.push(new TextRun({ text, font: FONT, ...style }));
      return;
    }
    if (!(child instanceof HTMLElement)) return;
    const tag = child.tagName;
    if (tag === "BR") {
      out.push(new TextRun({ break: 1 }));
    } else if (tag === "B" || tag === "STRONG") {
      out.push(...runs(child, { ...style, bold: true }));
    } else if (tag === "I" || tag === "EM") {
      out.push(...runs(child, { ...style, italics: true }));
    } else if (tag === "A") {
      const href = child.getAttribute("href") ?? "";
      const children = runs(child, { ...style, color: ACCENT }) as TextRun[];
      if (href) out.push(new ExternalHyperlink({ link: href, children }));
      else out.push(...children);
    } else {
      out.push(...runs(child, style));
    }
  });
  return out;
}

function paragraph(children: ParagraphChild[], options: ConstructorParameters<typeof Paragraph>[0] & object = {}) {
  return new Paragraph({ ...options, children });
}

function contactLine(contact: HTMLElement): Paragraph {
  // Spans are separated by " · " on paper (a CSS ::before); a <br> starts the second line.
  const children: ParagraphChild[] = [];
  let first = true;
  contact.childNodes.forEach((child) => {
    if (child instanceof HTMLElement && child.tagName === "BR") {
      children.push(new TextRun({ break: 1 }));
      first = true;
      return;
    }
    if (!(child instanceof HTMLElement) || child.tagName !== "SPAN") return;
    if (!first) children.push(new TextRun({ text: " · ", font: FONT, color: "999999", size: pt(9.5) }));
    children.push(...runs(child, { size: pt(9.5), color: "333333" }));
    first = false;
  });
  // 14pt below, in twips.
  return paragraph(children, { spacing: { after: 280 } });
}

function headerLine(header: HTMLElement): Paragraph {
  const [title, meta] = [...header.children] as HTMLElement[];
  const children: ParagraphChild[] = title ? runs(title, { bold: true }) : [];
  if (meta) children.push(new TextRun({ children: [new Tab(), clean(meta.textContent ?? "").trim()], italics: true, color: MUTED, font: FONT }));
  return paragraph(children, { tabStops: [{ type: TabStopType.RIGHT, position: TEXT_WIDTH }], keepNext: true });
}

/** Walks the block structure of the body into Word paragraphs. */
function blocks(root: Element): Paragraph[] {
  const out: Paragraph[] = [];
  for (const el of [...root.children] as HTMLElement[]) {
    const tag = el.tagName;
    const cls = el.classList;
    if (tag === "H1") {
      out.push(paragraph(runs(el, { bold: true, size: pt(20) }), { spacing: { after: 40 } }));
    } else if (tag === "H2") {
      out.push(
        paragraph(runs(el, { bold: true, size: pt(12), allCaps: true }), {
          spacing: { before: 240, after: 120 },
          keepNext: true,
          border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: INK, space: 2 } },
        })
      );
    } else if (tag === "P" && cls.contains("headline")) {
      out.push(paragraph(runs(el, { bold: true, color: ACCENT, size: pt(11.5) }), { spacing: { after: 80 } }));
    } else if (cls.contains("contact")) {
      out.push(contactLine(el));
    } else if (cls.contains("job-header") || cls.contains("project-header")) {
      out.push(headerLine(el));
    } else if (tag === "UL" || tag === "OL") {
      for (const li of [...el.children] as HTMLElement[]) {
        out.push(paragraph(runs(li), { numbering: { reference: "bullets", level: 0 }, spacing: { after: 40 } }));
      }
    } else if (tag === "P") {
      const muted = cls.contains("letter-date");
      out.push(
        paragraph(runs(el, muted ? { color: MUTED, size: pt(10) } : {}), {
          spacing: { after: 120 },
          alignment: el.closest(".letter") && !muted ? AlignmentType.JUSTIFIED : undefined,
        })
      );
    } else if (el.children.length > 0) {
      // .job, .project, .skills, .letter: containers; their children carry the content.
      out.push(...blocks(el));
      if (cls.contains("job") || cls.contains("project")) out.push(paragraph([], { spacing: { after: 60 } }));
    } else if (clean(el.textContent ?? "").trim()) {
      out.push(paragraph(runs(el)));
    }
  }
  return out;
}

/** Indentation in the HTML is not content: trim it at the edges of every block. */
function trimEdges(root: Element) {
  root.querySelectorAll("h1, h2, p, li, span").forEach((el) => {
    const first = el.firstChild;
    const last = el.lastChild;
    if (first?.nodeType === Node.TEXT_NODE) first.textContent = (first.textContent ?? "").replace(/^\s+/, "");
    if (last?.nodeType === Node.TEXT_NODE) last.textContent = (last.textContent ?? "").replace(/\s+$/, "");
  });
}

export async function htmlToDocx(html: string): Promise<Blob> {
  const page = new DOMParser().parseFromString(html, "text/html");
  trimEdges(page.body);
  const doc = new Document({
    creator: "jobscope",
    title: page.title,
    styles: { default: { document: { run: { font: FONT, size: pt(10.5), color: INK } } } },
    numbering: {
      config: [
        {
          reference: "bullets",
          levels: [
            {
              level: 0,
              format: LevelFormat.BULLET,
              text: "•",
              alignment: AlignmentType.LEFT,
              style: { paragraph: { indent: { left: 320, hanging: 220 } } },
            },
          ],
        },
      ],
    },
    sections: [{ properties: { page: { size: PAGE, margin: MARGIN } }, children: blocks(page.body) }],
  });
  return Packer.toBlob(doc);
}
