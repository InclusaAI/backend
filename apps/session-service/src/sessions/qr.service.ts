import { Injectable } from "@nestjs/common";
import * as QRCode from "qrcode";

/**
 * Renders the session join link as a QR code in the formats the audience-access
 * page and the public display download menu ask for.
 *
 * PNG/SVG come from the `qrcode` package. PDF is written by hand: the QR
 * matrix is drawn as vector rectangles into a minimal one-page PDF, which avoids
 * pulling a second rendering dependency just to embed the same image.
 */
@Injectable()
export class QrService {
  private readonly options = {
    errorCorrectionLevel: "M" as const,
    margin: 2,
    width: 512,
  };

  png(text: string): Promise<Buffer> {
    return QRCode.toBuffer(text, { ...this.options, type: "png" });
  }

  svg(text: string): Promise<string> {
    return QRCode.toString(text, { ...this.options, type: "svg" });
  }

  pdf(text: string): Buffer {
    const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
    const size = qr.modules.size;
    const data = qr.modules.data;

    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const qrSize = 400;
    const left = (pageWidth - qrSize) / 2;
    const bottom = (pageHeight - qrSize) / 2;
    const module = qrSize / size;

    let content = "0 0 0 rg\n";
    for (let row = 0; row < size; row++) {
      for (let column = 0; column < size; column++) {
        if (!data[row * size + column]) continue;
        const x = left + column * module;
        // PDF's origin is bottom-left; the QR matrix starts at the top.
        const y = bottom + (size - 1 - row) * module;
        content += `${x.toFixed(2)} ${y.toFixed(2)} ${module.toFixed(
          2,
        )} ${module.toFixed(2)} re f\n`;
      }
    }

    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << >> /Contents 4 0 R >>`,
      `<< /Length ${Buffer.byteLength(
        content,
      )} >>\nstream\n${content}endstream`,
    ];

    let pdf = "%PDF-1.4\n";
    const offsets: number[] = [];
    objects.forEach((object, index) => {
      offsets.push(Buffer.byteLength(pdf));
      pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });

    const xrefOffset = Buffer.byteLength(pdf);
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) {
      pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${
      objects.length + 1
    } /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    return Buffer.from(pdf, "binary");
  }
}
