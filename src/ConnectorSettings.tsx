export function ConnectorSettings({ notify }: { notify: (s: string) => void }) {
  return (
    <section>
      <h3>浏览器收藏</h3>
      <p className="micro muted">在任意网页打开工具栏中的 Folio，即可直接收藏到浏览器文献库。</p>
    </section>
  );
}
