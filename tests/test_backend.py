"""Vérifie le setup PocketBase avec un faux serveur, sans identifiants réels."""
import json
import os
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch


class Response:
    status = 200

    def __init__(self, data):
        self.data = data

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def read(self):
        return json.dumps(self.data).encode()


class BackendTests(unittest.TestCase):
    def check_setup(self, exists):
        mutations = []

        def urlopen(req, timeout):
            self.assertEqual(timeout, 15)
            url = req.full_url
            if url.endswith('auth-with-password'):
                return Response({'token': 'test-token'})
            if 'perPage=100' in url:
                return Response({'items': [{'id': 'users-id', 'name': 'users'}]})
            if 'filter=' in url:
                return Response({'items': [{'id': 'collection-id'}] if exists else []})
            if '/records?' in url:
                return Response({'items': []})
            mutations.append((req.get_method(), json.loads(req.data)))
            return Response({'id': 'collection-id'})

        with patch.dict(os.environ, {'PB_ADMIN_PASS': 'test-password', 'PB_ADMIN_EMAIL': 'admin@example.com'}), patch('urllib.request.urlopen', urlopen):
            runpy.run_path(str(Path(__file__).resolve().parents[1] / 'server' / 'setup.py'))
        self.assertEqual(len(mutations), 2)
        for method, body in mutations:
            self.assertEqual(method, 'PATCH' if exists else 'POST')
            self.assertIn('@request.auth.id != ""', body['listRule'])
            self.assertIn('@request.body.user:changed = false', body['updateRule'])

    def test_existing_collections_are_hardened(self):
        self.check_setup(True)

    def test_new_collections_have_owner_rules(self):
        self.check_setup(False)


if __name__ == '__main__':
    unittest.main()
