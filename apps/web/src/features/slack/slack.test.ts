import { describe, expect, it } from 'vitest';
import { channelLabel } from './useSlack';

describe('channelLabel', () => {
  it('shows exactly one #', () => {
    expect(channelLabel('#new-channel')).toBe('#new-channel');
    expect(channelLabel('alerts')).toBe('#alerts');
    expect(channelLabel(undefined)).toBe('Slack');
  });
});
