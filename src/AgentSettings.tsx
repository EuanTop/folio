export function AgentSettings({ notify }: { notify: (text: string) => void }) {
  return (
    <section>
      <h3>Agent</h3>
      <p className="micro muted">插件文献库独立保存在浏览器。当前版本的 Agent 桥接尚未启用。</p>
    </section>
  );
}
