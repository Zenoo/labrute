import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeClanPost } from '../lib/utils/sanitizeClanPost.js';

test('preserves the clan editor’s rich text and media markup', () => {
  const post = [
    '<h2>Clan news</h2><blockquote><p><strong>Welcome</strong> <em>back</em></p></blockquote>',
    '<ol start="3"><li><a href="https://example.com/">Details</a></li></ol>',
    '<figure class="image image-style-side"><img src="https://example.com/logo.png" alt="Logo" />',
    '<figcaption>Clan logo</figcaption></figure>',
    '<figure class="table"><table><tbody><tr><td colspan="2">Results</td></tr></tbody></table></figure>',
    '<figure class="media"><oembed url="https://example.com/video"></oembed></figure>',
  ].join('');

  assert.equal(sanitizeClanPost(post), post);
});

test('keeps safe content while removing active markup and unsupported attributes', () => {
  const post = [
    '<p id="untrusted" style="color: red">Hello</p>',
    '<script>discarded text</script>',
    '<iframe src="https://example.com/"></iframe>',
    '<img src="https://example.com/logo.png" onload="unused" />',
    '<a href="data:text/plain,example">Details</a>',
    '<oembed url="data:text/plain,example"></oembed>',
  ].join('');

  const cleaned = '<p>Hello</p><img src="https://example.com/logo.png" />'
    + '<a>Details</a><oembed></oembed>';

  assert.equal(sanitizeClanPost(post), cleaned);
  assert.equal(sanitizeClanPost(cleaned), cleaned);
});
