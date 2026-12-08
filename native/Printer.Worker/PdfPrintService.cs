using System.Drawing.Printing;
using System.Runtime.InteropServices;
namespace Printer.Worker;
public class PdfPrintService
{
    public ImageResult RenderPdf(PdfRenderRequest request)
    {
        if (request.PageIndex < 0 || request.MaxDimension is < 1 or > 5000) throw new WorkerException("INVALID_PARAMS", "Invalid PDF page index or preview size.");
        if (string.Equals(Path.GetFullPath(request.SourcePath), Path.GetFullPath(request.OutputPath), StringComparison.OrdinalIgnoreCase)) throw new WorkerException("IMMUTABLE_SOURCE", "Preview output must differ from source PDF.");
        lock (Pdfium.Gate)
        {
            using var pdf = Pdfium.Open(request.SourcePath);
            if (request.PageIndex >= pdf.PageCount) throw new WorkerException("INVALID_PAGE", "PDF page index is outside the document.");
            var page = Pdfium.FPDF_LoadPage(pdf.Handle, request.PageIndex);
            if (page == IntPtr.Zero) throw new WorkerException("PDF_ERROR", "Unable to load a PDF page.");
            try
            {
                var widthPt = Pdfium.FPDF_GetPageWidth(page);
                var heightPt = Pdfium.FPDF_GetPageHeight(page);
                if (!double.IsFinite(widthPt) || !double.IsFinite(heightPt) || widthPt <= 0 || heightPt <= 0) throw new WorkerException("PDF_ERROR", "PDF page has invalid dimensions.");
                var factor = request.MaxDimension / Math.Max(widthPt, heightPt);
                var width = Math.Max(1, (int)Math.Round(widthPt * factor));
                var height = Math.Max(1, (int)Math.Round(heightPt * factor));
                var nativeBitmap = Pdfium.FPDFBitmap_Create(width, height, 1);
                if (nativeBitmap == IntPtr.Zero) throw new WorkerException("PDF_ERROR", "Unable to allocate PDF preview bitmap.");
                try
                {
                    Pdfium.FPDFBitmap_FillRect(nativeBitmap, 0, 0, width, height, 0xffffffff);
                    Pdfium.FPDF_RenderPageBitmap(nativeBitmap, page, 0, 0, width, height, 0, 1);
                    using var bitmap = new Bitmap(width, height, Pdfium.FPDFBitmap_GetStride(nativeBitmap), System.Drawing.Imaging.PixelFormat.Format32bppArgb, Pdfium.FPDFBitmap_GetBuffer(nativeBitmap));
                    bitmap.SetResolution(72, 72);
                    ImageService.WriteDurable(bitmap, request.OutputPath);
                    return new(Path.GetFullPath(request.OutputPath), width, height, 72, 72);
                }
                finally { Pdfium.FPDFBitmap_Destroy(nativeBitmap); }
            }
            finally { Pdfium.FPDF_ClosePage(page); }
        }
    }
    public static void Validate(PrintRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.PdfPath) || !File.Exists(request.PdfPath)) throw new WorkerException("FILE_NOT_FOUND", "Print PDF was not found.");
        if (string.IsNullOrWhiteSpace(request.PrinterId) || request.Color is not ("color" or "mono") || request.Orientation is not ("portrait" or "landscape") || string.IsNullOrWhiteSpace(request.JobName))
            throw new WorkerException("INVALID_PARAMS", "Invalid print settings.");
    }

    public object Submit(PrintRequest request)
    {
        Validate(request);
        lock (Pdfium.Gate)
        {
            using var pdf = Pdfium.Open(request.PdfPath);
            using var print = new PrintDocument();
            print.PrintController = new StandardPrintController();
            print.DocumentName = request.JobName.Length > 120 ? request.JobName[..120] : request.JobName;
            print.PrinterSettings.PrinterName = request.PrinterId;
            if (!print.PrinterSettings.IsValid) throw new WorkerException("PRINTER_NOT_FOUND", "Selected printer is unavailable.");
            var paper = print.PrinterSettings.PaperSizes.Cast<PaperSize>().FirstOrDefault(p => p.RawKind.ToString() == request.PaperSizeId);
            if (paper is null) throw new WorkerException("PAPER_SIZE_UNSUPPORTED", "Selected paper size is not reported by the driver.");
            if (!SpoolerService.MediaTypes(request.PrinterId).Any(t => t.Id == request.PaperTypeId)) throw new WorkerException("PAPER_TYPE_UNSUPPORTED", "Selected paper type is not reported by the driver.");
            if (request.Color == "color" && !print.PrinterSettings.SupportsColor) throw new WorkerException("COLOR_UNSUPPORTED", "This printer does not report color printing.");
            print.DefaultPageSettings.PaperSize = paper;
            print.DefaultPageSettings.Landscape = request.Orientation == "landscape";
            print.DefaultPageSettings.Color = request.Color == "color";
            print.DefaultPageSettings.Margins = new Margins(0, 0, 0, 0);
            SpoolerService.ApplyMediaType(print.PrinterSettings, print.DefaultPageSettings, request.PaperTypeId);
            // Copies, order, N-up, and manual duplex have already been composed by main.
            print.PrinterSettings.Copies = 1;
            print.PrinterSettings.Collate = false;
            print.PrinterSettings.Duplex = Duplex.Simplex;
            print.OriginAtMargins = false;
            var index = 0;
            print.PrintPage += (_, args) =>
            {
                var page = Pdfium.FPDF_LoadPage(pdf.Handle, index);
                if (page == IntPtr.Zero) throw new WorkerException("PDF_ERROR", "Unable to load a PDF page.");
                try
                {
                    var hdc = args.Graphics!.GetHdc();
                    try
                    {
                        var width = (int)Math.Round(Pdfium.FPDF_GetPageWidth(page) * GetDeviceCaps(hdc, 88) / 72.0);
                        var height = (int)Math.Round(Pdfium.FPDF_GetPageHeight(page) * GetDeviceCaps(hdc, 90) / 72.0);
                        // HDC origin is the printable rectangle; PDF origin is physical paper.
                        Pdfium.FPDF_RenderPage(hdc, page, -GetDeviceCaps(hdc, 112), -GetDeviceCaps(hdc, 113), width, height, 0, 0x800 | 1 | (request.Color == "mono" ? 8 : 0));
                    }
                    finally { args.Graphics.ReleaseHdc(hdc); }
                }
                finally { Pdfium.FPDF_ClosePage(page); }
                index++;
                args.HasMorePages = index < pdf.PageCount;
            };
            print.Print();
            // PrintDocument does not reliably expose the spooler job ID. Do not infer it
            // from queue diffs (another process may submit simultaneously).
            return new { status = "submitted", jobIds = Array.Empty<int>() };
        }
    }

    [DllImport("gdi32.dll")] private static extern int GetDeviceCaps(IntPtr hdc, int index);
}

internal sealed class Pdfium : IDisposable
{
    internal static readonly object Gate = new();
    private static bool initialized;
    private GCHandle buffer;
    public IntPtr Handle { get; private set; }
    public int PageCount { get; private set; }
    private Pdfium() { }
    public static Pdfium Open(string path)
    {
        if (!initialized)
        {
            NativeLibrary.Load(Path.Combine(AppContext.BaseDirectory, "_win64", "pdfium.dll"));
            NativeLibrary.SetDllImportResolver(typeof(Pdfium).Assembly, (name, _, _) => name == "pdfium-worker" ? NativeLibrary.Load(Path.Combine(AppContext.BaseDirectory, "_win64", "pdfium.dll")) : IntPtr.Zero);
            FPDF_InitLibrary();
            initialized = true;
        }
        var pdf = new Pdfium();
        try
        {
            var bytes = File.ReadAllBytes(path);
            pdf.buffer = GCHandle.Alloc(bytes, GCHandleType.Pinned);
            pdf.Handle = FPDF_LoadMemDocument64(pdf.buffer.AddrOfPinnedObject(), (nuint)bytes.LongLength, null);
            if (pdf.Handle == IntPtr.Zero) throw new WorkerException("PDF_ERROR", $"PDF is invalid or encrypted (PDFium error {FPDF_GetLastError()}).");
            pdf.PageCount = FPDF_GetPageCount(pdf.Handle);
            if (pdf.PageCount < 1) throw new WorkerException("PDF_ERROR", "PDF has no printable pages.");
            return pdf;
        }
        catch { pdf.Dispose(); throw; }
    }
    public void Dispose()
    {
        if (Handle != IntPtr.Zero) { FPDF_CloseDocument(Handle); Handle = IntPtr.Zero; }
        if (buffer.IsAllocated) buffer.Free();
    }
    [DllImport("pdfium-worker")] private static extern void FPDF_InitLibrary();
    [DllImport("pdfium-worker")] private static extern IntPtr FPDF_LoadMemDocument64(IntPtr bytes, nuint size, [MarshalAs(UnmanagedType.LPUTF8Str)] string? password);
    [DllImport("pdfium-worker")] private static extern uint FPDF_GetLastError();
    [DllImport("pdfium-worker")] private static extern int FPDF_GetPageCount(IntPtr document);
    [DllImport("pdfium-worker")] private static extern void FPDF_CloseDocument(IntPtr document);
    [DllImport("pdfium-worker")] internal static extern IntPtr FPDF_LoadPage(IntPtr document, int index);
    [DllImport("pdfium-worker")] internal static extern void FPDF_ClosePage(IntPtr page);
    [DllImport("pdfium-worker")] internal static extern double FPDF_GetPageWidth(IntPtr page);
    [DllImport("pdfium-worker")] internal static extern double FPDF_GetPageHeight(IntPtr page);
    [DllImport("pdfium-worker")] internal static extern void FPDF_RenderPage(IntPtr hdc, IntPtr page, int x, int y, int width, int height, int rotation, int flags);
    [DllImport("pdfium-worker")] internal static extern IntPtr FPDFBitmap_Create(int width, int height, int alpha);
    [DllImport("pdfium-worker")] internal static extern void FPDFBitmap_Destroy(IntPtr bitmap);
    [DllImport("pdfium-worker")] internal static extern void FPDFBitmap_FillRect(IntPtr bitmap, int x, int y, int width, int height, uint color);
    [DllImport("pdfium-worker")] internal static extern IntPtr FPDFBitmap_GetBuffer(IntPtr bitmap);
    [DllImport("pdfium-worker")] internal static extern int FPDFBitmap_GetStride(IntPtr bitmap);
    [DllImport("pdfium-worker")] internal static extern void FPDF_RenderPageBitmap(IntPtr bitmap, IntPtr page, int x, int y, int width, int height, int rotation, int flags);
}
