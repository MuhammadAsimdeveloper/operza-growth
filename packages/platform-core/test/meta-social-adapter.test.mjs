import test from 'node:test';
import assert from 'node:assert/strict';
import { metaSocialAdapter } from '../src/provider-adapters.mjs';

test('Meta Social adapter verifies a Page token against the configured Page ID', async () => {
  const calls = [];
  const result = await metaSocialAdapter.verify({
    secret: 'a'.repeat(40),
    config: { pageId: '123456789012345' },
    fetchFn: async (url, options) => {
      calls.push({ url: String(url), options });
      return {
        ok: true,
        status: 200,
        async json() { return { id: '123456789012345', name: 'Operza Test Page' }; }
      };
    }
  });
  assert.equal(result.verified, true);
  assert.equal(result.accountName, 'Operza Test Page');
  assert.match(calls[0].url, /123456789012345\?fields=id,name$/);
  assert.match(calls[0].options.headers.Authorization, /^Bearer /);
});

test('Meta Social adapter publishes a Facebook Page feed post and returns the provider receipt', async () => {
  let request;
  const result = await metaSocialAdapter.dispatch({
    secret: 'a'.repeat(40),
    config: { pageId: '123456789012345' },
    payload: { platform: 'facebook', body: 'A real post', link: 'https://example.com/news' },
    fetchFn: async (url, options) => {
      request = { url: String(url), options };
      return {
        ok: true,
        status: 200,
        async json() { return { id: '123456789012345_987654321' }; }
      };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.providerAccepted, true);
  assert.equal(result.providerPostId, '123456789012345_987654321');
  assert.match(request.url, /123456789012345\/feed$/);
  const params = new URLSearchParams(request.options.body);
  assert.equal(params.get('message'), 'A real post');
  assert.equal(params.get('link'), 'https://example.com/news');
});

test('Meta Social adapter creates and publishes an Instagram image container', async () => {
  const calls = [];
  const result = await metaSocialAdapter.dispatch({
    secret: 'a'.repeat(40),
    config: { pageId: '123456789012345', instagramBusinessId: '987654321012345' },
    payload: {
      platform: 'instagram',
      body: 'Product launch',
      imageUrl: 'https://cdn.example.com/launch.jpg'
    },
    fetchFn: async (url, options) => {
      calls.push({ url: String(url), options });
      return {
        ok: true,
        status: 200,
        async json() {
          return calls.length === 1
            ? { id: 'container-123' }
            : { id: 'instagram-post-456' };
        }
      };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.providerPostId, 'instagram-post-456');
  assert.equal(result.providerContainerId, 'container-123');
  assert.match(calls[0].url, /987654321012345\/media$/);
  assert.match(calls[1].url, /987654321012345\/media_publish$/);
  assert.equal(new URLSearchParams(calls[1].options.body).get('creation_id'), 'container-123');
});

test('Meta Social adapter rejects unsupported networks and unsafe Instagram media URLs', async () => {
  const unsupported = await metaSocialAdapter.dispatch({
    secret: 'a'.repeat(40),
    config: { pageId: '123456789012345' },
    payload: { platform: 'linkedin', body: 'Hello' },
    fetchFn: async () => { throw new Error('Must not call network'); }
  });
  assert.equal(unsupported.ok, false);
  assert.equal(unsupported.code, 'SOCIAL_PLATFORM_UNSUPPORTED');

  const unsafe = await metaSocialAdapter.dispatch({
    secret: 'a'.repeat(40),
    config: { instagramBusinessId: '987654321012345' },
    payload: { platform: 'instagram', body: 'Hello', imageUrl: 'http://cdn.example.com/image.jpg' },
    fetchFn: async () => { throw new Error('Must not call network'); }
  });
  assert.equal(unsafe.ok, false);
  assert.equal(unsafe.code, 'INVALID_INSTAGRAM_IMAGE_URL');
});

test('Meta social adapter marks ambiguous provider-side publish failures as indeterminate', async () => {
  const facebook = await metaSocialAdapter.dispatch({
    secret: 'a'.repeat(40),
    config: { pageId: '123456789012345' },
    payload: { platform: 'facebook', body: 'Potentially accepted post' },
    fetchFn: async () => ({
      ok: false,
      status: 500,
      async json() { return { error: { message: 'Internal provider error' } }; }
    })
  });
  assert.equal(facebook.ok, false);
  assert.equal(facebook.indeterminate, true);
  assert.equal(facebook.code, 'META_FACEBOOK_PUBLISH_FAILED');

  let calls = 0;
  const instagram = await metaSocialAdapter.dispatch({
    secret: 'a'.repeat(40),
    config: { instagramBusinessId: '987654321012345' },
    payload: {
      platform: 'instagram',
      body: 'Potentially accepted post',
      imageUrl: 'https://cdn.example.com/post.jpg'
    },
    fetchFn: async () => {
      calls += 1;
      return calls === 1
        ? { ok: true, status: 200, async json() { return { id: 'container-1' }; } }
        : { ok: false, status: 503, async json() { return { error: { message: 'Unavailable' } }; } };
    }
  });
  assert.equal(instagram.ok, false);
  assert.equal(instagram.indeterminate, true);
  assert.equal(instagram.code, 'META_INSTAGRAM_PUBLISH_FAILED');
});
