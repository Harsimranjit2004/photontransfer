/** Hand a verified file to the user. Never opens or executes it. */
export async function saveFile(name: string, mime: string, bytes: Uint8Array): Promise<"saved" | "cancelled"> {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime || "application/octet-stream" });
  const picker = (window as unknown as { showSaveFilePicker?: (o: { suggestedName: string }) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (picker && window.top === window) {
    try {
      const handle = await picker({ suggestedName: name });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      return "saved";
    } catch (e) {
      if ((e as DOMException).name === "AbortError") return "cancelled";
      /* fall through to a plain download */
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  return "saved";
}

export function downloadText(name: string, text: string, mime = "text/plain"): void {
  void saveBlobPlain(name, new Blob([text], { type: mime }));
}

function saveBlobPlain(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
