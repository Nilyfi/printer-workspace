import type { DeviceCatalog } from "@printer/contracts";
import type { Language } from "../shared/language";

type WorkerError = { code?: string; message?: string };

const russianErrors: Record<string, string> = {
  CANCELLED: "Операция отменена.",
  COLOR_UNSUPPORTED: "Принтер не сообщает поддержку цветной печати.",
  DPI_UNSUPPORTED: "Драйвер сканера не поддерживает выбранное разрешение.",
  DRIVER_ERROR: "Драйвер не смог применить настройки принтера.",
  FILE_NOT_FOUND: "Файл не найден.",
  IMAGE_TOO_LARGE: "Изображение слишком большое для исправления перспективы.",
  INVALID_CROP: "Область обрезки должна целиком находиться внутри изображения.",
  INVALID_PAGE: "Страница не найдена в документе PDF.",
  INVALID_PARAMS: "Проверьте параметры операции.",
  INVALID_PERSPECTIVE: "Проверьте положение углов для исправления перспективы.",
  INVALID_REGION: "Проверьте границы области сканирования.",
  INVALID_SOURCE: "Предпросмотр области доступен со стекла.",
  JOB_EXISTS: "Это задание уже выполняется.",
  NO_PAGES: "Сканер не вернул ни одной страницы.",
  PAPER_SIZE_UNSUPPORTED:
    "Драйвер принтера не поддерживает выбранный размер бумаги.",
  PAPER_TYPE_UNSUPPORTED:
    "Драйвер принтера не поддерживает выбранный тип бумаги.",
  PDF_ERROR: "Не удалось обработать PDF. Проверьте файл и защиту паролем.",
  PRINTER_NOT_FOUND: "Принтер недоступен. Обновите список устройств.",
  SCAN_AREA_UNAVAILABLE:
    "Драйвер не сообщил полную область сканирования. Выберите размер бумаги.",
  SCAN_AREA_UNSUPPORTED: "Выбранная область превышает границы сканера.",
  SCANNER_NOT_FOUND: "Сканер недоступен. Обновите список устройств.",
  SOURCE_UNSUPPORTED:
    "Драйвер не поддерживает выбранный источник сканирования.",
};

export function workerErrorMessage(
  language: Language,
  error: WorkerError | undefined,
  fallback: string,
): string {
  if (
    language === "ru" &&
    error?.code &&
    Object.hasOwn(russianErrors, error.code)
  )
    return russianErrors[error.code]!;
  return error?.message ?? fallback;
}

const englishStatus: Record<string, string> = {
  "Получение предварительного скана со стекла…":
    "Acquiring a preview scan from the flatbed…",
  "Сканирование…": "Scanning…",
  "Не удалось запустить чтение состояния принтера.":
    "Could not start reading the printer status.",
  "Драйвер не смог прочитать уровни картриджей.":
    "The driver could not read cartridge levels.",
  "Принтер вернул некорректное состояние картриджей.":
    "The printer returned invalid cartridge status.",
  "Чтение состояния принтера отменено.":
    "Reading printer status was cancelled.",
  "Принтер не ответил за 9 секунд. Проверьте питание и USB-подключение.":
    "The printer did not respond within 9 seconds. Check its power and USB connection.",
  "Не удалось прочитать уровни картриджей. Проверьте подключение принтера.":
    "Could not read cartridge levels. Check the printer connection.",
  "Выбранный принтер больше не установлен. Обновите список устройств.":
    "The selected printer is no longer installed. Refresh the device list.",
  "Не удалось получить уровни по USB. Проверьте питание и подключение принтера и повторите обновление.":
    "Could not read cartridge levels over USB. Check the printer power and connection, then try again.",
  "Не удалось получить уровни картриджей через USB или драйвер Windows. Проверьте питание и подключение принтера.":
    "Could not read cartridge levels over USB or through the Windows driver. Check the printer power and connection.",
  "Принтер сообщил уровень не для всех картриджей.":
    "The printer did not report levels for all cartridges.",
  "Принтер не сообщил числовые уровни картриджей. Неизвестный уровень не означает 0%.":
    "The printer did not report numeric cartridge levels. An unknown level does not mean 0%.",
  "Драйвер Windows не предоставляет уровни картриджей для этого подключения.":
    "The Windows driver cannot report cartridge levels for this connection.",
  "Драйвер не сообщил числовые уровни картриджей.":
    "The driver did not report numeric cartridge levels.",
  "Не удалось получить уровни картриджей. Проверьте подключение принтера и повторите запрос.":
    "Could not read cartridge levels. Check the printer connection and try again.",
};

export function workerStatus(language: Language, message: string): string {
  return language === "en" && Object.hasOwn(englishStatus, message)
    ? englishStatus[message]!
    : message;
}

export function localizeDeviceCatalog(
  catalog: DeviceCatalog,
  language: Language,
): DeviceCatalog {
  if (language === "ru") return catalog;
  const localizeAreas = (
    areas: DeviceCatalog["scanners"][number]["scanAreas"],
  ) =>
    areas?.map((area) => ({
      ...area,
      name:
        area.id === "full"
          ? "Entire scan area"
          : area.id === "Photo10x15"
            ? "Photo 10 × 15 cm"
            : area.name,
    }));
  return {
    ...catalog,
    scanners: catalog.scanners.map((scanner) => ({
      ...scanner,
      scanAreas: localizeAreas(scanner.scanAreas),
      feederScanAreas: localizeAreas(scanner.feederScanAreas),
    })),
    printers: catalog.printers.map((printer) => ({
      ...printer,
      capabilities: {
        ...printer.capabilities,
        paperTypes: printer.capabilities.paperTypes.map((paper) =>
          paper.id === "default" ? { ...paper, name: "Driver default" } : paper,
        ),
      },
    })),
  };
}
