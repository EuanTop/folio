import { text } from '../core/locale.ts';
import { useEffect, useRef, useState } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import { attachment } from '../extension/runtime/store.ts';
import remarkGfm from 'remark-gfm';
import type { Paper } from '../core/model.ts';
import { api, download } from './api.ts';
function NoteImage({ id, alt }: { id: string; alt: string }) {
  const [url, setURL] = useState('');
  useEffect(() => {
    let active = true,
      objectURL = '';
    void attachment(id)
      .then((blob) => {
        if (!active || !['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(blob.type))
          return;
        objectURL = URL.createObjectURL(blob);
        setURL(objectURL);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectURL) URL.revokeObjectURL(objectURL);
    };
  }, [id]);
  return url ? <img src={url} alt={alt} style={{ maxWidth: '100%' }} /> : <span>{alt}</span>;
}
export function NoteEditor({
  paper,
  onRefresh,
}: {
  paper: Paper;
  onRefresh: (result: any) => void;
}) {
  const key = 'folio-note-draft-' + paper.id;
  const [initial] = useState(() => {
    const raw = localStorage.getItem(key);
    if (!raw) return { markdown: paper.notes, version: paper.notesUpdatedAt };
    try {
      const value = JSON.parse(raw);
      if (typeof value.markdown === 'string' && typeof value.version === 'string') return value;
    } catch {}
    return { markdown: raw, version: '' };
  });
  const recoveredConflict =
    initial.markdown !== paper.notes && initial.version !== paper.notesUpdatedAt;
  const [markdown, setMarkdown] = useState(initial.markdown as string);
  const [preview, setPreview] = useState(false);
  const [state, setState] = useState<'saved' | 'dirty' | 'saving' | 'error' | 'conflict'>(
    recoveredConflict ? 'conflict' : markdown === paper.notes ? 'saved' : 'dirty',
  );
  const [error, setError] = useState(
    recoveredConflict
      ? text(
          '草稿基于较早的笔记版本。请先复制草稿，再决定是否重新载入。',
          'This draft is based on an older note version. Copy it before deciding whether to reload.',
        )
      : '',
  );
  const current = useRef(markdown),
    base = useRef({ text: paper.notes, version: paper.notesUpdatedAt }),
    busy = useRef(false),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined),
    blocked = useRef(recoveredConflict);
  async function save() {
    if (busy.current || blocked.current || current.current === base.current.text) return;
    busy.current = true;
    setState('saving');
    const text = current.current;
    try {
      const result = await api(
        '/papers/' + paper.id + '/notes',
        { markdown: text, expectedNotesUpdatedAt: base.current.version },
        'PATCH',
      );
      base.current = { text, version: result.result.notesUpdatedAt };
      if (current.current === text) {
        localStorage.removeItem(key);
        setState('saved');
      } else {
        localStorage.setItem(
          key,
          JSON.stringify({ markdown: current.current, version: base.current.version }),
        );
        setState('dirty');
      }
      onRefresh(result);
      setError('');
    } catch (e) {
      const message = (e as Error).message;
      blocked.current = message.includes('其他');
      setError(message);
      setState(blocked.current ? 'conflict' : 'error');
    } finally {
      busy.current = false;
      if (!blocked.current && current.current !== text) {
        timer.current = setTimeout(save, 650);
      }
    }
  }
  useEffect(() => {
    if (paper.notesUpdatedAt !== base.current.version) {
      if (current.current === base.current.text) {
        base.current = { text: paper.notes, version: paper.notesUpdatedAt };
        current.current = paper.notes;
        setMarkdown(paper.notes);
        setState('saved');
      } else {
        blocked.current = true;
        setState('conflict');
        setError(
          text(
            '笔记已被其他窗口或 Agent 修改。当前草稿已保存在本机，请先复制草稿再重新载入。',
            'This note changed in another window or agent. Your draft was saved locally. Copy it before reloading.',
          ),
        );
      }
    }
  }, [paper.notesUpdatedAt]);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (current.current !== base.current.text && !busy.current && !blocked.current) void save();
    },
    [],
  );
  function update(text: string) {
    current.current = text;
    setMarkdown(text);
    localStorage.setItem(key, JSON.stringify({ markdown: text, version: base.current.version }));
    setState(blocked.current ? 'conflict' : 'dirty');
    clearTimeout(timer.current);
    timer.current = setTimeout(save, 650);
  }
  return (
    <section className="note-editor">
      <header>
        <h3>{text('笔记', 'Notes')}</h3>
        <div className="note-controls">
          <button
            className="text-button"
            onClick={() =>
              download(
                markdown,
                (paper.citekey || 'folio-note') + '.md',
                'text/markdown;charset=utf-8',
              )
            }
          >
            {text('导出 Markdown', 'Export Markdown')}
          </button>
          <span className={'note-save-state ' + state} aria-live="polite">
            {
              {
                saved: text('已保存', 'Saved'),
                dirty: text('待保存', 'Unsaved'),
                saving: text('保存中', 'Saving'),
                error: text('保存失败', 'Save failed'),
                conflict: text('存在冲突', 'Conflict'),
              }[state]
            }
          </span>
          <div className="note-mode">
            <button aria-pressed={!preview} onClick={() => setPreview(false)}>
              {text('编辑', 'Edit')}
            </button>
            <button aria-pressed={preview} onClick={() => setPreview(true)}>
              {text('预览', 'Preview')}
            </button>
          </div>
        </div>
      </header>
      {preview ? (
        <div className="markdown-body">
          {markdown ? (
            <Markdown
              remarkPlugins={[remarkGfm]}
              urlTransform={(url, key) =>
                key === 'src' && /^folio-attachment:[a-f0-9-]{36}$/i.test(url)
                  ? url
                  : defaultUrlTransform(url)
              }
              components={{
                img: ({ src, alt }) => {
                  if (typeof src === 'string' && src.startsWith('folio-attachment:')) {
                    const id = src.slice('folio-attachment:'.length);
                    return paper.attachments.some((a) => a.id === id) ? (
                      <NoteImage id={id} alt={alt || ''} />
                    ) : (
                      <span>{alt}</span>
                    );
                  }
                  return <img src={src} alt={alt} />;
                },
              }}
            >
              {markdown}
            </Markdown>
          ) : (
            <p className="muted">{text('还没有笔记', 'No notes yet')}</p>
          )}
        </div>
      ) : (
        <textarea
          aria-label={text('Markdown 笔记', 'Markdown notes')}
          placeholder={text(
            '写下理解、摘录或后续想法… 支持 Markdown',
            'Add thoughts, excerpts, or follow-up ideas. Markdown is supported.',
          )}
          value={markdown}
          onChange={(e) => update(e.target.value)}
          spellCheck={false}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 's') {
              e.preventDefault();
              void save();
            }
          }}
        />
      )}
      {error && (
        <div className="note-error" role="alert">
          <p>{error}</p>
          <button className="button" onClick={() => navigator.clipboard.writeText(current.current)}>
            {text('复制草稿', 'Copy draft')}
          </button>
          {state === 'conflict' ? (
            <button
              className="button"
              onClick={() => {
                if (
                  !window.confirm(
                    text(
                      '重新载入会放弃当前编辑区的草稿，请先复制。继续？',
                      'Reloading discards this draft. Copy it first. Continue?',
                    ),
                  )
                )
                  return;
                base.current = { text: paper.notes, version: paper.notesUpdatedAt };
                current.current = paper.notes;
                setMarkdown(paper.notes);
                localStorage.removeItem(key);
                blocked.current = false;
                setError('');
                setState('saved');
              }}
            >
              {text('重新载入', 'Reload')}
            </button>
          ) : (
            <button className="button" onClick={() => void save()}>
              {text('重试保存', 'Retry save')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
