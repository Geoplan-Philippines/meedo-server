import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { env } from '../../../core/config/env.config';
import type { CloudinaryService } from '../../../shared/cloudinary/cloudinary.service';

/** Most files one client request, client reply, or staff comment may carry. */
export const MAX_ATTACHMENTS_PER_MESSAGE = 5;
/** Upload limit on the public support and tracking pages. */
export const MAX_EXTERNAL_ATTACHMENT_BYTES = 10 * 1024 * 1024;

export interface TicketAttachmentResult {
  url: string;
  name: string;
  mimeType: string;
  bytes: number;
  /** Cloudinary resource kind. 'image' renders inline. Anything else is a file chip. */
  resourceType: string;
}

/** Where signed-in staff uploads are stored. */
export const internalAttachmentFolder = (organizationId: string): string =>
  `meedo-v3/ticket-attachments/${organizationId}`;

/** Where uploads from the public support and tracking pages are stored. */
export const externalAttachmentFolder = (organizationId: string): string =>
  `meedo-v3/external-ticket-attachments/${organizationId}`;

export async function uploadTicketAttachment(
  cloudinary: CloudinaryService,
  file: Express.Multer.File,
  folder: string,
): Promise<TicketAttachmentResult> {
  const result = await cloudinary.uploadFile(file, folder);
  return {
    url: result.secure_url,
    name: file.originalname,
    mimeType: file.mimetype,
    bytes: result.bytes ?? file.size,
    resourceType: result.resource_type,
  };
}

const CLOUDINARY_HOST = 'res.cloudinary.com';
const RESOURCE_TYPES = ['image', 'raw', 'video'];

/**
 * Accepts only files this API uploaded to one of `folders` on our own Cloudinary
 * account, so a message can never carry a link to another site. The URL is
 * returned normalized; the kind comes from the URL, not from the caller.
 */
export function assertOwnAttachments(
  attachments: readonly TicketAttachmentResult[] | undefined,
  folders: readonly string[],
): TicketAttachmentResult[] {
  return (attachments ?? []).map((attachment) => {
    const { url, resourceType } = parseOwnUrl(attachment.url, folders);
    return { url, name: attachment.name, mimeType: attachment.mimeType, bytes: attachment.bytes, resourceType };
  });
}

function parseOwnUrl(value: string, folders: readonly string[]): { url: string; resourceType: string } {
  const url = URL.canParse(value) ? new URL(value) : null;
  const [, cloudName, resourceType, delivery, ...rest] = url?.pathname.split('/') ?? [];
  const path = (/^v\d+$/.test(rest[0] ?? '') ? rest.slice(1) : rest).join('/');
  const isOwn =
    url?.protocol === 'https:' &&
    url.host === CLOUDINARY_HOST &&
    !url.username &&
    !url.search &&
    !url.hash &&
    cloudName === env.CLOUDINARY_CLOUD_NAME &&
    RESOURCE_TYPES.includes(resourceType) &&
    delivery === 'upload' &&
    folders.some((folder) => path.startsWith(`${folder}/`) && /^[^/]+$/.test(path.slice(folder.length + 1)));
  if (!url || !isOwn) {
    throw new BadRequestException('One attachment wasn\'t uploaded here. Remove it and upload the file again.');
  }
  return { url: url.href, resourceType };
}

/** For a nullable Json column: undefined keeps it NULL when there are no files. */
export function toAttachmentsJson(attachments: TicketAttachmentResult[]): Prisma.InputJsonValue | undefined {
  return attachments.length ? attachments.map((attachment) => ({ ...attachment })) : undefined;
}

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/**
 * Adds files to the end of a description in the exact form the client's markdown
 * editor saves them: images inline, everything else as a `data-file` chip.
 */
export function appendAttachmentsMarkdown(description: string, attachments: readonly TicketAttachmentResult[]): string {
  if (!attachments.length) return description;
  const files = attachments.map(({ url, name, mimeType, bytes }) => {
    // Parentheses would end a markdown link early.
    const href = url.replace(/\(/g, '%28').replace(/\)/g, '%29');
    if (mimeType.startsWith('image/')) {
      return `![${name.replace(/[[\]()\\<>!`\r\n]+/g, ' ').trim() || 'image'}](${href})`;
    }
    const label = escapeHtml(name.replace(/[\r\n]+/g, ' '));
    return `<a href="${escapeHtml(href)}" data-name="${label}" data-size="${bytes}" data-mime="${escapeHtml(mimeType)}" data-file="true" class="md-file" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  return `${description}\n\n${files.join('\n\n')}`;
}
