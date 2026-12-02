import { describe, expect, it } from "vitest";
import {
  buildPresentationExportHtml,
  extractBodyFragmentAndStyles,
} from "../utils/html-preview-document";

describe("html-preview-document (M3 T1 section-to-div normalization)", () => {
  it("converts nested <section> tags into balanced <div>...</div> pairs without leaving unclosed divs", () => {
    const rawHtml = `<!DOCTYPE html>
      <html lang="en">
        <head><style>.hero { color: var(--text-primary); }</style></head>
        <body>
          <section id="outer" class="hero">
            <h1>Title</h1>
            <section class="nested">
              <p>Nested content</p>
            </section>
          </section >
        </body>
      </html>`;

    const { styles, bodyHtml } = extractBodyFragmentAndStyles(rawHtml);

    expect(styles).toContain(".hero");
    expect(bodyHtml).not.toMatch(/<\/?section\b/i);
    expect(bodyHtml).toContain('<div id="outer" class="hero">');
    expect(bodyHtml).toContain('<div class="nested">');

    const openDivs = bodyHtml.match(/<div\b/gi) ?? [];
    const closeDivs = bodyHtml.match(/<\/div>/gi) ?? [];
    expect(openDivs).toHaveLength(2);
    expect(closeDivs).toHaveLength(2);
  });

  it("preserves balanced nested divs inside buildPresentationExportHtml slide sections", () => {
    const html = buildPresentationExportHtml({
      slides: [
        {
          id: "slide-1",
          code: "SLD-01",
          title: "Hero",
          headline: "Hero",
          subtitle: "Sub",
          kpi1: 1,
          kpi2: "OK",
          kpi3: "5ms",
        },
      ],
      customHtmlBySlideId: {
        "slide-1": '<section class="inner"><section data-ff-id="kpi"><p>Val</p></section></section>',
      },
    });

    const sectionMatch = html.match(/<section class="slide"[^>]*>([\s\S]*?)<\/section>/i);
    expect(sectionMatch).not.toBeNull();
    const slideInner = sectionMatch![1];
    expect(slideInner).not.toMatch(/<\/?section\b/i);
    expect(slideInner.match(/<div\b/gi) ?? []).toHaveLength(2);
    expect(slideInner.match(/<\/div>/gi) ?? []).toHaveLength(2);
  });
});
