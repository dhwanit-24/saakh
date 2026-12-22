import { describe, expect, it } from 'vitest';
import { fitSize } from './photo';

describe('shrinking a photo before upload', () => {
  it('a big phone photo fits in 800 px, same shape', () => {
    expect(fitSize(4000, 3000)).toEqual({ w: 800, h: 600 });
    expect(fitSize(3000, 4000)).toEqual({ w: 600, h: 800 });
  });
  it('a small photo stays as it is', () => {
    expect(fitSize(640, 480)).toEqual({ w: 640, h: 480 });
  });
});
