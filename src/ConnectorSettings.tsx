import { text } from '../core/locale.ts';
export function ConnectorSettings({ notify }: { notify: (s: string) => void }) {
  return (
    <section>
      <h3>{text('浏览器收藏', 'Browser capture')}</h3>
      <p className="micro muted">
        {text(
          '在任意网页打开工具栏中的 Folio，即可直接收藏到浏览器文献库。',
          'Open Folio in your toolbar to save a reference to this browser.',
        )}
      </p>
    </section>
  );
}
