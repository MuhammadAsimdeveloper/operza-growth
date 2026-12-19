import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { Badge, StatusBadge } from '../components/ui';
import { useStore, uid } from '../lib/store';
import { num, shortDate, timeOf, toDateTimeInput } from '../lib/format';
import { api } from '../lib/api';
import type { SocialPost } from '../lib/types';

const PLATFORMS: Array<SocialPost['platforms'][number]> = ['facebook', 'instagram', 'linkedin', 'tiktok', 'google'];
const COLUMNS: Array<{ status: SocialPost['status']; title: string }> = [
  { status: 'draft', title: 'Drafts' },
  { status: 'scheduled', title: 'Scheduled' },
  { status: 'published', title: 'Published' },
];

export default function Social() {
  const { state, dispatch } = useStore();
  const [composing, setComposing] = useState(false);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [publishFeedback, setPublishFeedback] = useState('');

  useEffect(() => {
    let active = true;
    api.crm.list('socialPosts').then((res) => {
      if (!active || !res?.data || !Array.isArray(res.data)) return;
      for (const p of res.data) {
        if (!state.posts.some((sp) => sp.id === p.id)) {
          dispatch({
            type: 'post/add',
            post: {
              id: p.id,
              body: p.body || '',
              platforms: Array.isArray(p.platforms) ? p.platforms : ['linkedin'],
              status: p.status || 'draft',
              scheduledAt: p.scheduledAt || new Date().toISOString(),
              likes: Number(p.likes) || 0,
              comments: Number(p.comments) || 0,
              imageUrl: p.imageUrl || '',
              link: p.link || '',
            },
          });
        }
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [state.posts, dispatch]);

  const handlePublish = async (postId: string) => {
    if (publishingId) return;
    setPublishingId(postId);
    setPublishFeedback('');
    try {
      const result = await api.social.publish(postId);
      if (result?.post?.status === 'published') {
        dispatch({ type: 'post/status', id: postId, status: 'published' });
        setPublishFeedback('Provider confirmed publication.');
      } else {
        setPublishFeedback('Provider did not confirm publication. The post remains in its current state.');
      }
    } catch (err) {
      setPublishFeedback(err instanceof Error ? err.message : 'Publishing failed. The post remains unchanged.');
    } finally {
      setPublishingId(null);
    }
  };

  const published = state.posts.filter((p) => p.status === 'published');
  const engagement = published.reduce((s, p) => s + p.likes + p.comments, 0);

  return (
    <main className="operza-dashboard atlas-dashboard">
      <header className="atlas-dashboard__header">
        <div className="atlas-dashboard__heading">
          <div className="atlas-dashboard__breadcrumb">Workspace <span>/</span> Marketing &amp; Social</div>
          <h1>Social Planner &amp; Broadcasts</h1>
        </div>
        <div className="atlas-dashboard__toolbar">
          <button className="atlas-quick-action-button" onClick={() => setComposing(true)}>
            <Icon name="plus" size={13} /> New Post
          </button>
        </div>
      </header>

      {publishFeedback && (
        <div className="callout callout--warning" role="status" style={{ marginBottom: 14 }}>
          {publishFeedback}
        </div>
      )}
      <section className="atlas-hero">
        <div className="atlas-eyebrow">SOCIAL PUBLISHING</div>
        <h2>Social Planner &amp; Publishing</h2>
        <p>Publish through a verified Meta Page connection to Facebook and Instagram Business. Other networks remain draft-only until their provider adapters are connected.</p>
      </section>

      <section className="atlas-kpis" aria-label="Social metrics">
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Scheduled Posts</span>
            <span className="atlas-status atlas-status--healthy">Queued</span>
          </div>
          <div className="atlas-kpi__value">{state.posts.filter((p) => p.status === 'scheduled').length}</div>
          <div className="atlas-kpi__note">Upcoming calendar queue</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Published Posts</span>
            <span className="atlas-status atlas-status--healthy">Live</span>
          </div>
          <div className="atlas-kpi__value">{published.length}</div>
          <div className="atlas-kpi__note">Published this month</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Recorded Engagement</span>
            <span className="atlas-status atlas-status--healthy">Interactions</span>
          </div>
          <div className="atlas-kpi__value">{num(engagement)}</div>
          <div className="atlas-kpi__note">Not yet synced from social providers</div>
        </article>
        <article className="operza-kpi atlas-kpi">
          <div className="atlas-kpi__meta">
            <span className="atlas-kpi__label">Supported Networks</span>
            <span className="atlas-status atlas-status--healthy">Synced</span>
          </div>
          <div className="atlas-kpi__value">2</div>
          <div className="atlas-kpi__note">Facebook Page · Instagram Business</div>
        </article>
      </section>

      <div className="card-premium" style={{ marginTop: 22, padding: '16px 20px', marginBottom: 20 }}>
        <div className="card__head" style={{ marginBottom: 12 }}>
          <div className="card__title">Supported Publishing</div>
          <div className="card__actions">
            <span className="badge badge--accent">Meta adapter available</span>
          </div>
        </div>
        <div className="row row--wrap" style={{ gap: 10 }}>
          {PLATFORMS.map((p) => (
            <span key={p} className="tag" style={{ height: 28, padding: '0 11px', gap: 7, textTransform: 'capitalize', opacity: p === 'facebook' || p === 'instagram' ? 1 : 0.55 }}>
              <Icon name={p} size={14} /> {p}{p === 'facebook' || p === 'instagram' ? ' · publish' : ' · draft only'}
            </span>
          ))}
        </div>
      </div>

      <div className="board" style={{ marginTop: 0 }}>
        {COLUMNS.map((col) => {
          const posts = state.posts
            .filter((p) => p.status === col.status)
            .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
          return (
            <div className="column" key={col.status} style={{ flex: '1 1 300px' }}>
              <div className="column__head">
                <span className="column__name">{col.title}</span>
                <span className="column__count">{posts.length}</span>
              </div>
              <div className="column__list" style={{ minHeight: 120 }}>
                {posts.length === 0 && (
                  <div className="empty" style={{ padding: '28px 12px' }}>
                    <span className="hint">Nothing here</span>
                  </div>
                )}
                {posts.map((p) => (
                  <article key={p.id} className="deal" style={{ cursor: 'default' }}>
                    <div className="row" style={{ gap: 5, marginBottom: 7 }}>
                      {p.platforms.map((pl) => (
                        <span
                          key={pl}
                          className="nav__icon"
                          title={pl}
                          style={{ background: 'var(--surface-3)', borderRadius: 5, padding: 3, color: 'var(--text-2)' }}
                        >
                          <Icon name={pl} size={13} />
                        </span>
                      ))}
                      <span className="spacer" />
                      {p.status !== 'published' ? (
                        <button
                          className="btn btn--ghost btn--sm"
                          style={{ height: 22, padding: '0 6px' }}
                          disabled={publishingId === p.id || publishingId !== null}
                          onClick={() => {
                            if (p.status === 'scheduled' || p.status === 'draft') {
                              void handlePublish(p.id);
                            }
                          }}
                        >
                          {publishingId === p.id ? 'Submitting…' : 'Publish Now'}
                        </button>
                      ) : (
                        <StatusBadge status="published" />
                      )}
                    </div>
                    <div style={{ fontSize: 12.5, lineHeight: 1.45 }}>{p.body}</div>
                    <div className="deal__foot" style={{ marginTop: 9 }}>
                      <span className="cell-sub">
                        {shortDate(p.scheduledAt)} · {timeOf(p.scheduledAt)}
                      </span>
                      {p.status === 'published' && (
                        <span className="row" style={{ gap: 8, fontSize: 11.5, color: 'var(--text-3)' }}>
                          <span className="row" style={{ gap: 3 }}>
                            <Icon name="star" size={12} /> {p.likes}
                          </span>
                          <span className="row" style={{ gap: 3 }}>
                            <Icon name="message" size={12} /> {p.comments}
                          </span>
                        </span>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {composing && (
        <Composer
          onClose={() => setComposing(false)}
          onSave={async (post) => {
            let finalId = post.id;
            try {
              const res = await api.crm.create('socialPosts', {
                body: post.body,
                platforms: post.platforms,
                status: post.status,
                scheduledAt: post.scheduledAt,
                likes: 0,
                comments: 0,
                imageUrl: post.imageUrl || '',
                link: post.link || '',
              });
              if (res?.id) finalId = res.id;
            } catch (err) {
              console.error('Failed to persist social post:', err);
            }
            dispatch({ type: 'post/add', post: { ...post, id: finalId } });
            setComposing(false);
          }}
        />
      )}
    </main>
  );
}

function Composer({ onClose, onSave }: { onClose: () => void; onSave: (post: SocialPost) => void }) {
  const [body, setBody] = useState('');
  const [selected, setSelected] = useState<SocialPost['platforms']>(['facebook']);
  const [when, setWhen] = useState(toDateTimeInput(new Date(Date.now() + 86_400_000)));
  const [imageUrl, setImageUrl] = useState('');
  const [link, setLink] = useState('');

  const toggle = (platform: SocialPost['platforms'][number]) =>
    setSelected((prev) => (prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform]));

  return (
    <Modal
      title="Create post"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn"
            disabled={!body.trim() || selected.length === 0}
            onClick={() =>
              onSave({
                id: uid('post'),
                body: body.trim(),
                platforms: selected,
                status: 'draft',
                scheduledAt: new Date(when).toISOString(),
                likes: 0,
                comments: 0,
                imageUrl: imageUrl.trim() || undefined,
                link: link.trim() || undefined,
              })
            }
          >
            Save draft
          </button>
          <button
            className="btn btn--primary"
            disabled={!body.trim() || selected.length === 0}
            onClick={() =>
              onSave({
                id: uid('post'),
                body: body.trim(),
                platforms: selected,
                status: 'scheduled',
                scheduledAt: new Date(when).toISOString(),
                likes: 0,
                comments: 0,
              })
            }
          >
            Schedule
          </button>
        </>
      }
    >
      <div className="field">
        <label>Post copy</label>
        <textarea
          className="textarea"
          placeholder="What do you want to share?"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          style={{ minHeight: 110 }}
          autoFocus
        />
        <span className="hint">{body.length} characters</span>
        <label className="field" style={{ marginTop: 12 }}>
          <span>Image URL (required for Instagram publishing)</span>
          <input className="input" type="url" value={imageUrl} onChange={(event) => setImageUrl(event.target.value)} placeholder="https://cdn.example.com/image.jpg" />
        </label>
        <label className="field" style={{ marginTop: 10 }}>
          <span>Link preview (Facebook only)</span>
          <input className="input" type="url" value={link} onChange={(event) => setLink(event.target.value)} placeholder="https://example.com/article" />
        </label>
      </div>
      <div className="field">
        <label>Channels</label>
        <div className="row row--wrap" style={{ gap: 6 }}>
          {PLATFORMS.map((p) => {
            const on = selected.includes(p);
            return (
              <button
                key={p}
                type="button"
                className="btn btn--sm"
                onClick={() => toggle(p)}
                style={{
                  textTransform: 'capitalize',
                  borderColor: on ? 'var(--accent)' : undefined,
                  background: on ? 'var(--accent-soft)' : undefined,
                  color: on ? 'var(--accent-ink)' : undefined,
                }}
              >
                <Icon name={p} size={13} /> {p}
              </button>
            );
          })}
        </div>
      </div>
      <div className="field">
        <label>Schedule for</label>
        <input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
      </div>
      {selected.length > 0 && (
        <div className="note">
          <div className="note__body">{body || 'Your post preview appears here.'}</div>
          <div className="note__meta">
            {selected.map((s) => `#${s}`).join(' ')} · {shortDate(new Date(when).toISOString())}
          </div>
        </div>
      )}
      <Badge tone="accent">Tip: drafts can be scheduled from the board later.</Badge>
    </Modal>
  );
}
