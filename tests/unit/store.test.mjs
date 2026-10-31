import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initializeStore, getStore, closeStore } from '../../out/server/store.js';

test('SQLite persists documents, rolls back failed writes and encrypts secret material', () => {
  const directory = mkdtempSync(join(tmpdir(), 'taskhive-store-test-'));
  try {
    const store = initializeStore(directory);
    assert.equal(getStore(), store);
    assert.equal(initializeStore(directory), store);
    assert.equal(store.get('teams', 'team-local').plan, 'local');
    assert.equal(store.get('projects', 'project-local').provider, 'none');
    assert.equal(store.get('projects', 'project-local').repoFullName, '');
    assert.deepEqual(store.list('providers'), []);
    assert.deepEqual(store.list('agents'), []);
    assert.deepEqual(store.list('machines'), []);
    store.put('test', { id: 'saved', title: 'Survives restart' });
    assert.throws(() => store.transaction(() => { store.put('test', { id: 'rollback' }); throw new Error('abort'); }));
    assert.equal(store.get('test', 'rollback'), undefined);
    const plaintext = 'a-private-value-that-must-not-appear-in-the-database';
    const encrypted = store.encrypt(plaintext);
    store.put('secrets', { id: 'secret-test', encryptedValue: encrypted });
    assert.equal(store.decrypt(encrypted), plaintext);
    assert.notEqual(store.encrypt(plaintext), encrypted);
    assert.equal(statSync(join(directory, 'secrets.key')).mode & 0o777, 0o600);
    closeStore();
    for (const file of readdirSync(directory)) assert.equal(readFileSync(join(directory, file)).includes(Buffer.from(plaintext)), false);
    const reopened = initializeStore(directory);
    assert.equal(reopened.get('test', 'saved').title, 'Survives restart');
    assert.equal(reopened.decrypt(reopened.get('secrets', 'secret-test').encryptedValue), plaintext);
    assert.equal(reopened.delete('test', 'saved'), true);
    assert.equal(reopened.delete('test', 'saved'), false);
  } finally { closeStore(); rmSync(directory, { recursive: true, force: true }); }
});
