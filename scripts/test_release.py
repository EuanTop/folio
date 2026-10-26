"""Security regression tests for source selection and credential-pattern blocking."""
import tempfile
import unittest
from pathlib import Path
from release_files import source_files, audit_bytes


class SourceExportTests(unittest.TestCase):
    def test_private_state_generated_bytes_and_symlinks_are_excluded(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            names = ['core/model.ts', 'docs/architecture.md', '.github/workflows/ci.yml',
                     '.env.example', '.env', '.cache/credentials.json', '.folio-data/library.json',
                     'qa/private.png', 'cloudflare/notion-oauth/.dev.vars.json',
                     'extension/public/formatter.wasm', 'scripts/__pycache__/private.py',
                     'src/node_modules/secret.json']
            for name in names:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('synthetic')
            (root / 'README.md').symlink_to(root / '.env')
            (root / 'core/private.json').symlink_to(root / '.env')
            selected = {p.relative_to(root).as_posix() for p in source_files(root)}
            self.assertEqual(selected, {'core/model.ts', 'docs/architecture.md',
                                        '.github/workflows/ci.yml', '.env.example'})

    def test_scanner_does_not_echo_credential(self):
        secret = b'secret_' + b'x' * 36
        with self.assertRaises(ValueError) as error:
            audit_bytes(Path('synthetic.ts'), secret)
        self.assertNotIn(secret.decode(), str(error.exception))
        self.assertIn('synthetic.ts', str(error.exception))
        audit_bytes(Path('.env.example'), b'FOLIO_NOTION_CLIENT_SECRET=')


if __name__ == '__main__':
    unittest.main()
