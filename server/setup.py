#!/usr/bin/env python3
"""One-shot PocketBase setup for VALENT1 Streaming (favorites + watch history sync).

Usage (PocketBase must be reachable, e.g. on the same host as the stack):
    PB_ADMIN_EMAIL='admin@example.com' PB_ADMIN_PASS='...' python3 setup.py

Idempotent: creates missing collections and refreshes their API rules.
Environment:
    PB_URL           PocketBase base URL (default http://127.0.0.1:8090)
    PB_ADMIN_EMAIL   Superuser email (required)
    PB_ADMIN_PASS    Superuser password (required, never commit it)
"""
import json
import os
import urllib.parse
import urllib.request
import urllib.error

PB = os.environ.get('PB_URL', 'http://127.0.0.1:8090').rstrip('/')
EMAIL = os.environ['PB_ADMIN_EMAIL']
PASS = os.environ['PB_ADMIN_PASS']
OWNER_RULE = '@request.auth.id != "" && @request.auth.id = user'
UPDATE_RULE = OWNER_RULE + ' && @request.body.user:changed = false'


def api(method, path, token=None, body=None):
    req = urllib.request.Request(
        PB + path,
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={
            'Content-Type': 'application/json',
            **({'Authorization': token} if token else {}),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            raw = r.read()
            return r.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:500]


def ensure_collection(name, schema, index_sql):
    q = urllib.parse.quote(f'name = "{name}"')
    st, data = api('GET', f'/api/collections?perPage=5&filter={q}', token)
    assert st == 200, f'list failed: {st} {data}'
    rules = {
        'listRule': OWNER_RULE, 'viewRule': OWNER_RULE,
        'createRule': OWNER_RULE, 'updateRule': UPDATE_RULE, 'deleteRule': OWNER_RULE,
    }
    if data['items']:
        existing = data['items'][0]
        st, data = api('PATCH', f'/api/collections/{existing["id"]}', token, rules)
        assert st == 200, f'update rules {name} failed: {st} {data}'
        print(f'{name}: rules updated, OK')
        return
    body = {
        'name': name,
        'type': 'base',
        # PocketBase >= 0.30: fields are declared via "fields" (not "schema").
        'fields': schema,
        **rules,
        'indexes': [index_sql],
    }
    st, data = api('POST', '/api/collections', token, body)
    assert st in (200, 201), f'create {name} failed: {st} {data}'
    print(f'{name}: created')


# 1. Superuser token
st, auth = api(
    'POST',
    '/api/collections/_superusers/auth-with-password',
    body={'identity': EMAIL, 'password': PASS},
)
assert st == 200, f'superuser auth failed: {st} {auth}'
token = auth['token']
print('superuser auth: OK')

# 2. ID of the users collection (relation target)
st, cols = api('GET', '/api/collections?perPage=100', token)
assert st == 200, cols
users_id = next(c['id'] for c in cols['items'] if c['name'] == 'users')
print(f'users collection id: {users_id}')

# 3. Collections (one row per user, owner-only rules)
ensure_collection(
    'user_favorites',
    [
        {
            'name': 'user',
            'type': 'relation',
            'required': True,
            'collectionId': users_id,
            'cascadeDelete': True,
            'maxSelect': 1,
        },
        {
            'name': 'mediaIds',
            'type': 'json',
            'required': False,
            'maxSize': 2000000,
        },
    ],
    'CREATE UNIQUE INDEX idx_user_favorites_user ON user_favorites (user)',
)

ensure_collection(
    'watch_progress',
    [
        {
            'name': 'user',
            'type': 'relation',
            'required': True,
            'collectionId': users_id,
            'cascadeDelete': True,
            'maxSelect': 1,
        },
        {
            'name': 'items',
            'type': 'json',
            'required': False,
            'maxSize': 5000000,
        },
    ],
    'CREATE UNIQUE INDEX idx_watch_progress_user ON watch_progress (user)',
)

# PocketBase returns an empty list (200) when a listRule does not match.
for collection in ('user_favorites', 'watch_progress'):
    st, data = api('GET', f'/api/collections/{collection}/records?perPage=1')
    assert st == 200 and data.get('items') == [], f'unexpected anonymous access: {st}'
    print(f'anonymous access {collection}: empty list, OK')
print('SETUP OK')
