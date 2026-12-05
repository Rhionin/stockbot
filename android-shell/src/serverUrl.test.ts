import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isSameServer, normalizeServerUrl } from './serverUrl.ts'

test('a bare host gets https', () => {
  assert.equal(normalizeServerUrl('pantry.example.com'), 'https://pantry.example.com')
})

test('keeps an explicit scheme and port, drops trailing slashes and whitespace', () => {
  assert.equal(normalizeServerUrl('  http://192.168.1.20:8080/  '), 'http://192.168.1.20:8080')
  assert.equal(normalizeServerUrl('https://example.com/stock/'), 'https://example.com/stock')
})

test('refuses input that cannot be a server address', () => {
  assert.equal(normalizeServerUrl(''), null)
  assert.equal(normalizeServerUrl('   '), null)
  assert.equal(normalizeServerUrl('ftp://example.com'), null)
  assert.equal(normalizeServerUrl('javascript:alert(1)'), null)
  assert.equal(normalizeServerUrl('https://'), null)
})

test('only pages on the saved origin stay in the app', () => {
  assert.equal(isSameServer('https://pantry.example.com', 'https://pantry.example.com/inventory'), true)
  assert.equal(isSameServer('https://pantry.example.com', 'https://evil.example.com/'), false)
  assert.equal(isSameServer('https://pantry.example.com', 'http://pantry.example.com/'), false)
  assert.equal(isSameServer('https://pantry.example.com', 'not a url'), false)
})
