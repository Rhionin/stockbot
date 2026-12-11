import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

describe('test setup', () => {
  it('fails a test that renders a list with a repeated key', () => {
    expect(() => render(<ul>{[1, 1].map((id, index) => <li key={id}>{index}</li>)}</ul>)).toThrow(/same key/);
  });

  it('lets a list with unique keys render', () => {
    expect(() => render(<ul>{[1, 2].map((id) => <li key={id}>{id}</li>)}</ul>)).not.toThrow();
  });
});
