import { BadRequestException } from '@nestjs/common';

import { env } from '../../../core/config/env.config';
import { appendAttachmentsMarkdown, assertOwnAttachments, externalAttachmentFolder, type TicketAttachmentResult } from './ticket-attachment';

const folder = externalAttachmentFolder('org-1');
const base = `https://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}`;
const attachment = (overrides: Partial<TicketAttachmentResult> = {}): TicketAttachmentResult => ({
  url: `${base}/image/upload/v1/${folder}/photo_abc.png`, name: 'photo.png', mimeType: 'image/png', bytes: 10, resourceType: 'image', ...overrides,
});

describe('assertOwnAttachments', () => {
  it('accepts our uploads and takes the kind from the URL', () => {
    const file = attachment({ url: `${base}/raw/upload/v1/${folder}/plan_x.docx`, resourceType: 'image' });
    expect(assertOwnAttachments([attachment(), file], [folder])).toEqual([attachment(), { ...file, resourceType: 'raw' }]);
    expect(assertOwnAttachments(undefined, [folder])).toEqual([]);
  });

  it.each([
    ['another site', `https://evil.example/image/upload/v1/${folder}/a.png`],
    ['a lookalike host', `https://res.cloudinary.com.evil.example/${env.CLOUDINARY_CLOUD_NAME}/image/upload/v1/${folder}/a.png`],
    ['another Cloudinary account', `https://res.cloudinary.com/someone-else/image/upload/v1/${folder}/a.png`],
    ['a remote fetch', `${base}/image/fetch/https://evil.example/${folder}/a.png`],
    ['another organization', `${base}/image/upload/v1/${externalAttachmentFolder('org-2')}/a.png`],
    ['a path that climbs out', `${base}/image/upload/v1/${folder}/../org-2/a.png`],
    ['plain http', `http://res.cloudinary.com/${env.CLOUDINARY_CLOUD_NAME}/image/upload/v1/${folder}/a.png`],
    ['a script', 'javascript:alert(1)'],
  ])('rejects %s', (_case, url) => {
    expect(() => assertOwnAttachments([attachment({ url })], [folder])).toThrow(BadRequestException);
  });
});

describe('appendAttachmentsMarkdown', () => {
  it('adds images inline and other files as the editor\'s download chip', () => {
    const result = appendAttachmentsMarkdown('Broken', [attachment(), attachment({ url: 'https://x/plan.pdf', name: 'plan.pdf', mimeType: 'application/pdf', bytes: 99 })]);
    expect(result).toBe(
      `Broken\n\n![photo.png](${attachment().url})\n\n<a href="https://x/plan.pdf" data-name="plan.pdf" data-size="99" data-mime="application/pdf" data-file="true" class="md-file" target="_blank" rel="noopener noreferrer">plan.pdf</a>`,
    );
  });

  it('neutralizes markup in file names', () => {
    const image = appendAttachmentsMarkdown('', [attachment({ name: 'x](javascript:alert(1)) <img>.png' })]);
    expect(image).not.toMatch(/javascript:alert\(|<img/);
    const file = appendAttachmentsMarkdown('', [attachment({ name: '"><script>alert(1)</script>.pdf', mimeType: 'application/pdf' })]);
    expect(file).not.toContain('<script>');
    expect(file).toContain('&lt;script&gt;');
  });

  it('leaves a description without files as it is', () => {
    expect(appendAttachmentsMarkdown('Broken', [])).toBe('Broken');
  });
});
