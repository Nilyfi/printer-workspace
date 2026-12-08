using Printer.Worker;
using Xunit;

namespace Printer.Worker.Tests;

public class PdfPrintServiceTests
{
    [Fact]
    public void PdfPreviewUsesBoundedRasterWithWhiteBackground()
    {
        var directory = Path.Combine(Path.GetTempPath(), "pdf-preview-" + Guid.NewGuid());
        Directory.CreateDirectory(directory);
        try
        {
            var source = Path.Combine(directory, "page.pdf");
            var output = Path.Combine(directory, "preview.png");
            File.WriteAllText(source, "%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj\n2 0 obj <</Type /Pages /Count 1 /Kids [3 0 R]>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 300 600]>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF");
            var result = new PdfPrintService().RenderPdf(new(source, output, 0, 1000));
            Assert.Equal(500, result.WidthPx);
            Assert.Equal(1000, result.HeightPx);
            using var bitmap = new System.Drawing.Bitmap(output);
            Assert.Equal(System.Drawing.Color.White.ToArgb(), bitmap.GetPixel(250, 500).ToArgb());
            Assert.Throws<WorkerException>(() => new PdfPrintService().RenderPdf(new(source, output + "2.png", 1, 1000)));
        }
        finally { Directory.Delete(directory, true); }
    }

    [Fact]
    public void MissingPdfIsRejectedBeforePrinterContact()
        => Assert.Throws<WorkerException>(() => PdfPrintService.Validate(new("C:/missing/does-not-exist.pdf", "printer", "mono", "portrait", "9", "plain", "test")));

    [Fact]
    public void PackagedPdfiumLoadsUnicodePathAndRejectsDamagedPdf()
    {
        var directory = Path.Combine(Path.GetTempPath(), "пдф-тест-" + Guid.NewGuid());
        Directory.CreateDirectory(directory);
        try
        {
            var path = Path.Combine(directory, "страница.pdf");
            File.WriteAllText(path, "%PDF-1.4\n1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj\n2 0 obj <</Type /Pages /Count 1 /Kids [3 0 R]>> endobj\n3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89]>> endobj\ntrailer <</Root 1 0 R>>\n%%EOF");
            lock (Pdfium.Gate)
            {
                using (var pdf = Pdfium.Open(path)) Assert.Equal(1, pdf.PageCount);
                File.WriteAllText(path, "broken PDF");
                Assert.Throws<WorkerException>(() => Pdfium.Open(path));
            }
        }
        finally { Directory.Delete(directory, true); }
    }
}
