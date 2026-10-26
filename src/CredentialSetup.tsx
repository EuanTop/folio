import { useState } from 'react';
import { ArrowSquareOutIcon, ArrowRightIcon } from '@phosphor-icons/react';
import { PROVIDER_SETUP, type SetupProvider } from '../core/provider-setup.ts';
export function CredentialSetup({
  provider,
  value,
  onChange,
  onConnect,
  busy,
}: {
  provider: SetupProvider;
  value: string;
  onChange: (value: string) => void;
  onConnect: () => void;
  busy: boolean;
}) {
  const [started, setStarted] = useState(false);
  const setup = PROVIDER_SETUP[provider];
  return (
    <div className="credential-setup">
      <div className="connection-step">
        <span className="step-index">1</span>
        <div>
          <h4>获取开放接口密钥</h4>
          <a
            className={'button ' + (started ? 'quiet' : 'primary')}
            href={setup.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setStarted(true)}
          >
            <ArrowSquareOutIcon size={16} />
            {setup.action}
          </a>
          {started ? (
            <ol className="setup-steps micro muted">
              {setup.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          ) : (
            <button className="text-button setup-existing" onClick={() => setStarted(true)}>
              我已有密钥
              <ArrowRightIcon size={14} />
            </button>
          )}
        </div>
      </div>
      {started && (
        <div className="connection-step">
          <span className="step-index">2</span>
          <div>
            <h4>返回 Folio，验证连接</h4>
            <label className="field">
              {setup.label}
              <input
                type="password"
                autoComplete="off"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={setup.placeholder}
              />
            </label>
            <button className="button primary" disabled={busy || !value.trim()} onClick={onConnect}>
              {busy ? '验证中…' : setup.submit}
            </button>
            <p className="micro muted">仅保存在本机。打开配置页面不会自动完成连接。</p>
          </div>
        </div>
      )}
    </div>
  );
}
