import type {
  DocumentSession,
  Page,
  PageCommand,
  Rotation,
} from "@printer/contracts";
import { clampCrop, physicalSize, validateQuad } from "./geometry";
import { clonePage, clonePages } from "./session";

function validatePage(page: Page): void {
  if (!page.id || !page.assetId)
    throw new Error("Page and asset identity are required");
  physicalSize(page);
}

function nextRevision(revision: number): number {
  if (
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    revision === Number.MAX_SAFE_INTEGER
  )
    throw new Error("Document revision is out of range");
  return revision + 1;
}

export function applyCommand(
  session: DocumentSession,
  command: PageCommand,
): DocumentSession {
  const pages = clonePages(session.pages);
  const history = session.history.map(clonePages);
  const result: DocumentSession = { ...session, pages, history };
  if (command.type === "undo") {
    const previous = history.pop();
    if (!previous) return result;
    result.pages = previous;
    result.revision = nextRevision(session.revision);
    if (!previous.some((p) => p.id === result.selectedPageId))
      result.selectedPageId = previous[0]?.id;
    return result;
  }
  if (command.type === "append") {
    validatePage(command.page);
    if (pages.some((p) => p.id === command.page.id))
      throw new Error("Duplicate page identity");
    const incoming = clonePage(command.page);
    if (incoming.crop) incoming.crop = clampCrop(incoming.crop, incoming);
    pages.push(incoming);
    result.selectedPageId = command.page.id;
  } else {
    const index = pages.findIndex((page) => page.id === command.pageId);
    if (index < 0) throw new Error(`Page not found: ${command.pageId}`);
    const page = pages[index];
    switch (command.type) {
      case "select":
        result.selectedPageId = page.id;
        return result;
      case "replace": {
        validatePage(command.page);
        const replacement = clonePage(command.page);
        replacement.id = page.id;
        replacement.rotation = 0;
        delete replacement.crop;
        delete replacement.perspective;
        pages[index] = replacement;
        break;
      }
      case "rotate":
        if (command.degrees !== 90)
          throw new Error("Rotation command must advance 90 degrees");
        page.rotation = ((page.rotation + 90) % 360) as Rotation;
        break;
      case "crop":
        delete page.perspective;
        if (command.rect) page.crop = clampCrop(command.rect, page);
        else delete page.crop;
        break;
      case "perspective":
        if (page.kind !== "image")
          throw Error("Perspective editing requires an image page");
        if (command.quad) {
          validateQuad(command.quad, page);
          page.perspective = command.quad.map((p) => ({
            ...p,
          })) as typeof command.quad;
        } else delete page.perspective;
        delete page.crop;
        break;
      case "delete":
        pages.splice(index, 1);
        if (result.selectedPageId === page.id)
          result.selectedPageId = pages[Math.min(index, pages.length - 1)]?.id;
        break;
      case "move":
        if (
          !Number.isInteger(command.toIndex) ||
          command.toIndex < 0 ||
          command.toIndex >= pages.length
        )
          throw new Error("Page destination index is out of range");
        if (command.toIndex === index) return result;
        pages.splice(index, 1);
        pages.splice(command.toIndex, 0, page);
        break;
      default:
        throw new Error("Unknown page command");
    }
  }
  history.push(clonePages(session.pages));
  result.revision = nextRevision(session.revision);
  return result;
}
