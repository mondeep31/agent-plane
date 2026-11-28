// One composer for new tasks and replies, laid out like T3 Code's:
// text on top; attach on the left; model chip, context and a round send button on the right;
// permission mode in small text underneath.
import type { ReactNode } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import type { ContextUsage } from '@agent-plane/shared';
import { AttachButton, AttachmentChips, type useAttachments } from './attach';
import { AgentPicker, ModeSwitch, type AgentChoice } from './models';
import { ContextMeter } from './usage';

export function Composer({
  id, value, onText, placeholder, onSubmit, canSubmit, busy, onStop, att, choice, onChoice, usage, crossProfileNote, autoFocus, rows = 2, above,
}: {
  id: string;
  value: string;
  onText: (v: string) => void;
  placeholder: string;
  onSubmit: () => void;
  canSubmit: boolean;
  busy?: boolean;
  onStop?: () => void;
  att: ReturnType<typeof useAttachments>;
  choice: AgentChoice;
  onChoice: (v: AgentChoice) => void;
  usage?: ContextUsage | null;
  crossProfileNote?: string;
  autoFocus?: boolean;
  rows?: number;
  above?: ReactNode;
}) {
  const stopMode = busy && !canSubmit && !!onStop;
  return (
    <div className="w-full">
      {above}
      <div className="rounded-[20px] border border-border bg-card transition-colors focus-within:border-input"
        onDrop={att.onDrop} onDragOver={(e) => e.preventDefault()}>
        {(att.items.length > 0 || att.busy) && <div className="px-4 pt-4"><AttachmentChips items={att.items} busy={att.busy} onRemove={att.remove} /></div>}
        <textarea id={id} rows={rows} autoFocus={autoFocus} placeholder={placeholder} value={value}
          onChange={(e) => onText(e.target.value)} onPaste={att.onPaste}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); onSubmit(); } }}
          className="block max-h-60 w-full resize-none bg-transparent px-4 pt-4 pb-2 text-[16px] leading-6 outline-none placeholder:text-faint sm:text-[15px]"
          style={{ fieldSizing: 'content' } as any} />
        <div className="flex items-center gap-1 px-2.5 pb-2.5">
          <AttachButton onFiles={att.add} />
          <span className="flex-1" />
          {usage ? <ContextMeter usage={usage} compact /> : null}
          <AgentPicker value={choice} onChange={onChoice} crossProfileNote={crossProfileNote} />
          {stopMode ? (
            <button type="button" aria-label="Stop" onClick={onStop}
              className="flex size-8 items-center justify-center rounded-full bg-foreground text-background transition-transform active:scale-95">
              <Square className="size-3 fill-current" />
            </button>
          ) : (
            <button type="button" aria-label="Send" onClick={onSubmit} disabled={!canSubmit}
              className="flex size-8 items-center justify-center rounded-full bg-foreground text-background transition-[transform,opacity] active:scale-95 disabled:bg-accent disabled:text-faint">
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
      </div>
      <div className="flex justify-end px-3 pt-1.5">
        <ModeSwitch value={choice} onChange={onChoice} />
      </div>
    </div>
  );
}
