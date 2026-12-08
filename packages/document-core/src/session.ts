import type {
  DocumentSession,
  DocumentSnapshot,
  Page,
} from "@printer/contracts";

export function clonePage(page: Page): Page {
  return {
    ...page,
    ...(page.crop ? { crop: { ...page.crop } } : {}),
    ...(page.perspective
      ? {
          perspective: page.perspective.map((p) => ({
            ...p,
          })) as Page["perspective"],
        }
      : {}),
  };
}

export function clonePages(pages: Page[]): Page[] {
  return pages.map(clonePage);
}

export function createSession(
  id: string = globalThis.crypto.randomUUID(),
): DocumentSession {
  if (!id.trim()) throw new Error("Session identity is required");
  return { id, revision: 0, pages: [], history: [] };
}

/** A captured revision has no mutable references into the live session or its history. */
export function snapshot(session: DocumentSession): DocumentSnapshot {
  const pages = clonePages(session.pages);
  for (const page of pages) {
    if (page.crop) Object.freeze(page.crop);
    if (page.perspective) {
      page.perspective.forEach(Object.freeze);
      Object.freeze(page.perspective);
    }
    Object.freeze(page);
  }
  Object.freeze(pages);
  return Object.freeze({
    id: session.id,
    revision: session.revision,
    pages,
    selectedPageId: session.selectedPageId,
  });
}
