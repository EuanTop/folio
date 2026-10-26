"""Exercise live callback failure using a deliberately invalid code; never reads user credentials."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile

origin = os.environ.get('FOLIO_NOTION_PUBLIC_ORIGIN', 'https://folio-notion-oauth.euan-9b2.workers.dev').rstrip('/')
extension = 'chrome-extension://nbjfnfllcfomebcjocplcafoaldbofhb'
with tempfile.TemporaryDirectory(prefix='folio-callback-check-') as directory:
    def request(path, body=None):
        output = Path(directory) / 'body'
        args = ['curl', '--silent', '--show-error', '--max-time', '22', '--output', str(output), '--write-out', '%{http_code}', '--header', 'Origin: ' + extension, origin + path]
        if body is not None:
            args += ['--header', 'Content-Type: application/json', '--data-binary', '@-']
        result = subprocess.run(args, input=None if body is None else json.dumps(body), capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError('Live OAuth check could not connect')
        raw = output.read_text()
        return int(result.stdout), json.loads(raw) if raw.startswith('{') else raw

    status, metadata = request('/metadata')
    assert status == 200 and metadata['ready'] and metadata['handoffVersion'] == 2
    verifier = secrets.token_urlsafe(32)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip('=')
    status, flow = request('/start', {'challenge': challenge})
    assert status == 200
    proof = {'ticket': flow['ticket'], 'verifier': verifier}
    status, before = request('/exchange', proof)
    assert status == 202 and before['stage'] == 'waiting'
    status, _ = request('/callback?state=' + flow['ticket'] + '&code=folio-diagnostic-invalid-' + secrets.token_hex(8))
    assert status == 303
    status, after = request('/exchange', proof)
    assert status == 400 and after['code'] == 'notion_code_invalid' and after['retryable'] is False
    status, state = request('/status?flow=' + flow['ticket'])
    assert state['stage'] == 'failed'
    status, html = request('/done?flow=' + flow['ticket'])
    assert status == 200 and state['message'] in html
    print(json.dumps({'ready': True, 'callback': 303, 'initialStage': before['stage'], 'terminalStage': state['stage'], 'providerOutcome': after['code'], 'providerStatus': after.get('detail', {}).get('upstreamStatus'), 'bothClientsSeeSameOutcome': True}, ensure_ascii=False, indent=2))
