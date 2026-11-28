// Composer attachments: pick, paste or drop files; upload to the Mac; show chips.
import { useRef, useState } from 'react';
import { FileText, Loader2, Paperclip, X } from 'lucide-react';
import type { Attachment } from '@agent-plane/shared';
import { upload, useStore } from './store';
import { Button } from './ui';

export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(0);
  const notify = useStore((s) => s.notify);

  const add = async (files: File[]) => {
    if (!files.length) return;
    setBusy((n) => n + 1);
    try {
      const atts = await upload(files);
      setItems((cur) => [...cur, ...atts]);
    } catch (e: any) {
      notify(e?.message ?? 'Upload failed');
    } finally {
      setBusy((n) => n - 1);
    }
  };
  const remove = (id: string) => setItems((cur) => cur.filter((a) => a.id !== id));
  const clear = () => setItems([]);
  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length) { e.preventDefault(); add(files); }
  };
  const onDrop = (e: React.DragEvent) => {
    const files = Array.from(e.dataTransfer.files);
    if (files.length) { e.preventDefault(); add(files); }
  };
  return { items, busy: busy > 0, add, remove, clear, onPaste, onDrop };
}

export const uploadUrl = (a: Attachment) => `/uploads/${a.id}/${encodeURIComponent(a.name)}`;
const isImg = (a: Attachment) => /^image\//.test(a.mime);

export function AttachButton({ onFiles }: { onFiles: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} id="attach-input" type="file" multiple hidden onChange={(e) => { onFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
      <Button variant="ghost-muted" size="icon" className="!size-8 rounded-full" aria-label="Attach files" title="Attach files or images" onClick={() => ref.current?.click()}>
        <Paperclip className="!size-4" />
      </Button>
    </>
  );
}

export function AttachmentChips({ items, busy, onRemove }: { items: Attachment[]; busy?: boolean; onRemove?: (id: string) => void }) {
  if (!items.length && !busy) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((a) => (
        <div key={a.id} className="group relative flex h-12 max-w-48 items-center gap-2 overflow-hidden rounded-lg border border-border bg-background pr-2">
          {isImg(a)
            ? <img src={uploadUrl(a)} alt="" className="h-full w-12 shrink-0 object-cover" />
            : <span className="flex h-full w-10 shrink-0 items-center justify-center bg-muted"><FileText className="size-4 text-muted-foreground" /></span>}
          <span className="min-w-0 truncate text-2xs">{a.name}</span>
          {onRemove && (
            <button aria-label={`Remove ${a.name}`} onClick={() => onRemove(a.id)}
              className="absolute top-0.5 right-0.5 flex size-4 items-center justify-center rounded-full bg-foreground/80 text-background opacity-90 hover:opacity-100">
              <X className="size-2.5" />
            </button>
          )}
        </div>
      ))}
      {busy && <div className="flex h-12 w-12 items-center justify-center rounded-lg border border-dashed border-input"><Loader2 className="size-4 animate-spin text-muted-foreground" /></div>}
    </div>
  );
}

/** Attachments shown inside a sent user message. */
export function SentAttachments({ items }: { items: Attachment[] }) {
  return (
    <div className="flex flex-wrap justify-end gap-1.5">
      {items.map((a) => isImg(a) ? (
        <a key={a.id} href={uploadUrl(a)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl border border-border">
          <img src={uploadUrl(a)} alt={a.name} className="max-h-48 max-w-60 object-cover" />
        </a>
      ) : (
        <a key={a.id} href={uploadUrl(a)} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-2xs hover:bg-accent">
          <FileText className="size-3.5 text-muted-foreground" />{a.name}
        </a>
      ))}
    </div>
  );
}
