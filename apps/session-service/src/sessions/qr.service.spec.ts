import { QrService } from "./qr.service";

// ts-jest cold start on Windows can exceed Jest's 5s default.
jest.setTimeout(30000);

describe("QrService", () => {
  const qr = new QrService();
  const link = "https://audience.inclusa.ai/join/K7QM2P";

  it("renders a PNG", async () => {
    const buffer = await qr.png(link);
    expect(buffer.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });

  it("renders an SVG", async () => {
    const svg = await qr.svg(link);
    expect(svg).toContain("<svg");
    expect(svg).toContain("</svg>");
  });

  it("renders a valid, self-contained PDF", () => {
    const pdf = qr.pdf(link);
    const text = pdf.toString("latin1");

    expect(text.startsWith("%PDF-")).toBe(true);
    expect(text).toContain("xref");
    expect(text).toContain("%%EOF");
    // startxref must point inside the file.
    const offset = Number(text.match(/startxref\n(\d+)/)?.[1]);
    expect(offset).toBeGreaterThan(0);
    expect(offset).toBeLessThan(pdf.length);
  });
});
