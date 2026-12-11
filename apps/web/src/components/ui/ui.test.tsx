import { Clock } from 'lucide-react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Avatar, initialOf } from './Avatar';
import { Button, buttonClasses } from './Button';
import { EmptyState } from './EmptyState';
import { Input } from './Input';
import { NumberInput } from './NumberInput';
import { Pill } from './Pill';
import { Select } from './Select';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe('Button', () => {
  it('defaults to type=button so it never submits a form by accident', () => {
    expect(html(<Button>Go</Button>)).toContain('type="button"');
    expect(html(<Button type="submit">Go</Button>)).toContain('type="submit"');
  });

  it('loading disables the button, marks it busy and shows a spinner instead of the icon', () => {
    const out = html(
      <Button loading icon={<span data-testid="icon" />}>
        Save
      </Button>,
    );
    expect(out).toContain('disabled=""');
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('animate-spin');
    expect(out).not.toContain('data-testid="icon"');
  });

  it('variant classes resolve to the design tokens, and className wins conflicts', () => {
    expect(buttonClasses({ variant: 'solid' })).toContain('bg-brand');
    expect(buttonClasses({ variant: 'outline-pill' })).toMatch(
      /rounded-full.*border-brand-line|border-brand-line.*rounded-full/,
    );
    expect(buttonClasses({ variant: 'link' })).not.toContain('h-9');
    const merged = buttonClasses({ variant: 'solid', size: 'md', className: 'h-12' });
    expect(merged).toContain('h-12');
    expect(merged).not.toContain('h-9');
    expect(buttonClasses({ fullWidth: true })).toContain('w-full');
  });
});

describe('Pill', () => {
  it.each([
    ['scheduled', 'text-scheduled-fg'],
    ['sent', 'text-sent-fg'],
    ['failed', 'text-failed-fg'],
    ['throttled', 'text-throttled-fg'],
    ['brand', 'bg-brand-soft'],
  ] as const)('%s tone uses %s', (tone, cls) => {
    expect(html(<Pill tone={tone}>x</Pill>)).toContain(cls);
  });

  it('renders the icon before the label', () => {
    const out = html(
      <Pill tone="scheduled" icon={<Clock />}>
        Tue 9:15:12 AM
      </Pill>,
    );
    expect(out.indexOf('<svg')).toBeLessThan(out.indexOf('Tue 9:15:12 AM'));
  });
});

describe('Avatar', () => {
  it('initialOf takes the first letter or digit, upper-cased', () => {
    expect(initialOf('amanda clark')).toBe('A');
    expect(initialOf('  "oliver"')).toBe('O');
    expect(initialOf('élodie')).toBe('É');
    expect(initialOf('')).toBe('?');
    expect(initialOf(null)).toBe('?');
  });

  it('falls back to the initial when there is no photo', () => {
    const out = html(<Avatar name="Amanda Clark" />);
    expect(out).toContain('aria-label="Amanda Clark"');
    expect(out).toContain('>A<');
    expect(out).not.toContain('<img');
  });

  it('renders the photo with alt text and no referrer', () => {
    const out = html(<Avatar name="Oliver" src="https://example.com/a.png" />);
    expect(out).toContain('<img');
    expect(out).toContain('alt="Oliver"');
    expect(out).toContain('referrerPolicy="no-referrer"');
  });
});

describe('inputs', () => {
  it('Input marks invalid fields for assistive tech and renders leading/trailing slots', () => {
    const out = html(
      <Input invalid leading={<i>L</i>} trailing={<b>T</b>} placeholder="Email ID" />,
    );
    expect(out).toContain('aria-invalid="true"');
    expect(out).toMatch(/<i>L<\/i>.*<input.*<b>T<\/b>/);
  });

  it('NumberInput is a numeric field with the "00" placeholder', () => {
    const out = html(<NumberInput aria-label="Hourly limit" />);
    expect(out).toContain('type="number"');
    expect(out).toContain('inputMode="numeric"');
    expect(out).toContain('placeholder="00"');
  });

  it('Select renders a disabled placeholder plus every option', () => {
    const out = html(
      <Select
        aria-label="From"
        placeholder="Pick a sender"
        defaultValue=""
        options={[
          { value: 'a', label: 'a@x.io' },
          { value: 'b', label: 'b@x.io' },
        ]}
      />,
    );
    expect(out).toContain('<option value="" disabled="" selected="">Pick a sender</option>');
    expect(out).toContain('<option value="a">a@x.io</option>');
    expect(out).toContain('<option value="b">b@x.io</option>');
  });
});

describe('EmptyState', () => {
  it('renders title, description and action, and omits empty slots', () => {
    const full = html(
      <EmptyState title="No emails" description="Nothing yet" action={<button>Compose</button>} />,
    );
    expect(full).toContain('No emails');
    expect(full).toContain('Nothing yet');
    expect(full).toContain('Compose');
    const bare = html(<EmptyState title="Only a title" />);
    expect(bare).not.toContain('<p');
  });
});
