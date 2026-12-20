import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { classifyImportDocument } from '@stockbot/shared/contract';

const fixturePath = resolve(dirname(fileURLToPath(import.meta.url)), 'fixtures/pi-sync-snapshot.json');
const snapshot = JSON.parse(readFileSync(fixturePath, 'utf8')) as Record<string, unknown>;

describe('classifyImportDocument', () => {
  it('accepts a Pi snapshot, with legacyUserId optional', () => {
    expect(snapshot).not.toHaveProperty('legacyUserId');
    expect(classifyImportDocument(snapshot)).toEqual({ ok: true, kind: 'pi', warnings: [] });
    expect(classifyImportDocument({ ...snapshot, legacyUserId: 'user-1' })).toEqual({ ok: true, kind: 'pi', warnings: [] });
  });

  it('warns about unknown keys without rejecting the document', () => {
    expect(classifyImportDocument({ ...snapshot, pushSubscriptions: [] })).toEqual({
      ok: true,
      kind: 'pi',
      warnings: ['pushSubscriptions'],
    });
  });

  it('rejects a user id that is not a string', () => {
    expect(classifyImportDocument({ ...snapshot, legacyUserId: 7 }).ok).toBe(false);
  });

  it('rejects a wrong schema version and accepts version 1 with an import id', () => {
    expect(classifyImportDocument({ ...snapshot, schemaVersion: 2 }).ok).toBe(false);
    expect(classifyImportDocument({ schemaVersion: 1, importId: 'import-1' })).toEqual({ ok: true, kind: 'hosted', warnings: [] });
    expect(classifyImportDocument({ schemaVersion: 1 }).ok).toBe(false);
  });

  it('rejects a document that is not an object', () => {
    expect(classifyImportDocument([]).ok).toBe(false);
    expect(classifyImportDocument(null).ok).toBe(false);
  });
});
