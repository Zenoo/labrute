import { clanPostAttributes } from '@labrute/core';
import sanitizeHtml from 'sanitize-html';

export const sanitizeClanPost = (html: string) => sanitizeHtml(html, {
  allowedTags: Object.keys(clanPostAttributes),
  allowedAttributes: clanPostAttributes,
  allowedClasses: {
    figure: ['image', 'image-style-side', 'media', 'table'],
    span: ['image-inline'],
    img: ['image-style-side'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: {
    img: ['http', 'https'],
    source: ['http', 'https'],
    oembed: ['http', 'https'],
  },
  allowedSchemesAppliedToAttributes: ['href', 'src', 'url'],
  allowProtocolRelative: false,
});
