import { text } from '../core/locale.ts';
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
  const englishSteps = [
    'Sign in to easyScholar and open User information → Open API.',
    'Copy the Secret Key and return here to verify it.',
  ];
  return (
    <div className="credential-setup">
      <div className="connection-step">
        <span className="step-index">1</span>
        <div>
          <h4>{text('获取开放接口密钥', 'Get an API key')}</h4>
          <a
            className={'button ' + (started ? 'quiet' : 'primary')}
            href={setup.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setStarted(true)}
          >
            <ArrowSquareOutIcon size={16} />
            {text(setup.action, 'Get a key from easyScholar')}
          </a>
          {started ? (
            <ol className="setup-steps micro muted">
              {setup.steps.map((step, index) => (
                <li key={step}>{text(step, englishSteps[index] ?? step)}</li>
              ))}
            </ol>
          ) : (
            <button className="text-button setup-existing" onClick={() => setStarted(true)}>
              {text('我已有密钥', 'I have a key')}
              <ArrowRightIcon size={14} />
            </button>
          )}
        </div>
      </div>
      {started && (
        <div className="connection-step">
          <span className="step-index">2</span>
          <div>
            <h4>{text('返回 Folio，验证连接', 'Return to Folio and verify the connection')}</h4>
            <label className="field">
              {text(setup.label, 'easyScholar API key')}
              <input
                type="password"
                autoComplete="off"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={text(setup.placeholder, 'Paste Secret Key')}
              />
            </label>
            <button className="button primary" disabled={busy || !value.trim()} onClick={onConnect}>
              {busy
                ? text('验证中…', 'Verifying…')
                : text(setup.submit, 'Verify and update metrics')}
            </button>
            <p className="micro muted">
              {text(
                '仅保存在本机。打开配置页面不会自动完成连接。',
                'Stored locally. Opening the provider page does not connect your account.',
              )}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
