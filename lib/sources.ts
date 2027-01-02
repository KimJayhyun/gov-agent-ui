export type Source = {
  ref?: number;
  document_title?: string;
  label?: string;
  collection_name?: string;
  start_page?: string;
  end_page?: string;
  snippet?: string;
  url?: string;
  preview_url?: string;
  download_url?: string;
};

export function parseSources(value: unknown): Source[] {
  if (!Array.isArray(value)) return [];
  const sources: Source[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const source: Source = {};
    if (Number.isSafeInteger(item.ref)) source.ref = item.ref;
    for (const key of ["document_title", "label", "collection_name", "start_page", "end_page", "snippet"] as const) {
      if (typeof item[key] === "string" && item[key].trim()) source[key] = item[key].trim();
    }
    for (const key of ["url", "preview_url", "download_url"] as const) {
      if (typeof item[key] !== "string") continue;
      const link = URL.parse(item[key]);
      if (link && ["https:", "http:"].includes(link.protocol)) source[key] = link.href;
    }
    if (source.document_title || source.label || source.snippet || source.url || source.preview_url || source.download_url) {
      sources.push(source);
    }
  }
  return sources;
}
